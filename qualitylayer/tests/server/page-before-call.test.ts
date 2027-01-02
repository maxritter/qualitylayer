// The person is called to a stop once its page stands. While the agent still draws it, the stop is open
// and can be decided, and every surface says the agent works. Real gates, hooks, pages and server reads.
import { afterAll, describe, expect, test } from "bun:test"
import { rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { waitGateCmd } from "../../src/cli/commands/gate-wait.ts"
import { makeHeldCall, type Reach, showStop } from "../../src/cli/commands/stop-shown.ts"
import { readProgress } from "../../src/core/board/progress.ts"
import type { BoardCard, BoardState } from "../../src/core/board/types.ts"
import { doneMeansOf } from "../../src/core/docs/done-means.ts"
import { openReview } from "../../src/core/done/open-review.ts"
import { provePoints } from "../../src/core/done/prove-points.ts"
import { applyGatePick, open, readGate, record } from "../../src/core/gate/gate.ts"
import { requestUnsaid } from "../../src/core/gate/unsaid-request.ts"
import { recordEdits } from "../../src/core/git/session-edits.ts"
import { listInbox } from "../../src/core/inbox/inbox.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { taskNotifications } from "../../src/core/interaction-shell/notification-items.ts"
import { shellStatus } from "../../src/core/interaction-shell/status.ts"
import { recordHook } from "../../src/core/live/record.ts"
import { createRun } from "../../src/core/run/registry.ts"
import { partOf } from "../../src/core/status/board.ts"
import { managerStatus } from "../../src/core/status/manager.ts"
import { DRAWING_MAX_MS } from "../../src/core/stop/drawing.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { advance } from "../../src/core/task/machine.ts"
import { showQuestion, waitForAnswer } from "../../src/core/task/question.ts"
import { appendEvent, createTask, patchReadme, type Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { type TaskDetail, taskSummary } from "../../src/server/api.ts"
import { taskDetail } from "../../src/server/api-detail.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { herdrView } from "../../src/server/herdr-view.ts"
import { phaseOf } from "../../src/ui/focus-question-model.ts"
import { ownWords } from "../../src/ui/home-rows-helpers.ts"
import { liveNoticesFor } from "../../src/ui/live-notify.ts"
import { statusOf } from "../../src/ui/live-status.ts"
import { homeNeedsYou } from "../../src/ui/model.ts"
import { stageTabs } from "../../src/ui/model-tabs.ts"
import { planNow, resultNow } from "../../src/ui/steps/implement/build-now.ts"
import { stepIsWorking } from "../../src/ui/steps/readiness.ts"
import { stageView } from "../../src/ui/steps/stage-view.ts"
import { stopMeta } from "../../src/ui/steps/stop/stop-meta.ts"
import {
  approve,
  cleanWorlds,
  draw,
  HTML,
  planned,
  reproduced,
  unwrap,
  type World,
  world,
} from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

const SESSION = "drawing-session"

/** The agent of the task, as its hooks report it. */
async function agentOf(w: World, task: Task, pid = process.pid) {
  const ctx = realCtx({
    cwd: w.cwd,
    env: {
      HOME: w.root,
      QUALITYLAYER_HOME: join(w.root, "home"),
      PATH: process.env.PATH,
      QUALITYLAYER_NO_COCKPIT: "1",
      QUALITYLAYER_NO_BROWSER: "1",
      QUALITYLAYER_SESSION: SESSION,
    },
  })
  await bindSession(ctx, task)
  const hook = (event: string, more: Record<string, unknown> = {}) =>
    recordHook(ctx, { session_id: SESSION, hook_event_name: event, ...more }, event, () => pid)
  const runs = (command: string) =>
    hook("PreToolUse", { tool_name: "Bash", tool_use_id: command, tool_input: { command } })
  return {
    hook,
    runs,
    draws: () =>
      hook("PreToolUse", {
        tool_name: "Write",
        tool_use_id: "draw",
        tool_input: { file_path: "page.html" },
      }),
    ends: () => hook("Stop"),
    asksPermission: () => hook("Notification", { notification_type: "permission_prompt" }),
  }
}

const idOf = (w: World, task: Task) => `${w.repo.id}~${task.slug}`
const at = (ctx: Ctx, ms: number): Ctx => ({ ...ctx, clock: { ...ctx.clock, now: () => ms } })

/** What each surface answers to "does this task need the person now?". */
async function surfaces(w: World, task: Task, now = Date.now()) {
  const ctx = at(w.ctx, now)
  const id = idOf(w, task)
  const row = unwrap(await taskSummary(ctx, id))
  const detail = unwrap(await taskDetail(ctx, id))
  const herdr = unwrap(await herdrView(ctx, null, id))
  const inbox = unwrap(await listInbox(ctx)).items.find((item) => item.slug === task.slug)
  const card = { id: "B-1", task: id, state: "active", stage: task.stage } as BoardCard
  const { cards } = await readProgress(ctx, w.repo, { cards: [card] } as BoardState)
  const management = await managerStatus(ctx, await w.load(task.slug))
  return {
    row,
    detail,
    says: {
      home: homeNeedsYou(row, now),
      sidebar: statusOf(row, now).row.group === "you",
      board: partOf(row, now, false) === "needs",
      card: cards[0]?.state === "needs-you",
      header: shellStatus(detail, now).state === "waits-for-you",
      banner: resolveTaskAttention(detail, now) !== null,
      feed: taskNotifications(row, now, null).length > 0,
      notice: liveNoticesFor(new Set(), [row], now).notices.length > 0,
      track: stageTabs(detail, now).some((tab) => tab.tone === "you"),
      herdr: herdr.kind === "task" && herdr.needsYou,
      cli: management.waiting_on.kind === "person",
      inbox: inbox?.needsAttention === true,
    },
  }
}

/** The list's own answer, for the cases where one surface is enough: all of them share the rule. */
async function called(w: World, task: Task, now = soon()): Promise<boolean> {
  return homeNeedsYou(unwrap(await taskSummary(at(w.ctx, now), idOf(w, task))), now)
}

/** The same task where the person approves in the agent's own window. */
const inOwnAgent = (task: TaskDetail): TaskDetail => ({ ...task, approvals: "terminal" })

/** What the result's page says first. */
function resultLead(task: TaskDetail) {
  const view = stageView(task, "verify")
  return view && resultNow(task, view, soon())
}

const every = (value: boolean) => ({
  ...{ home: value, sidebar: value, board: value, card: value, header: value, banner: value },
  ...{ feed: value, notice: value, track: value, herdr: value, cli: value, inbox: value },
})

/** The line under the stop's title in the App. */
function headerLine(detail: TaskDetail): string {
  const view = stageView(detail, "verify")
  if (view === null) throw new Error("No Verify page")
  return stopMeta(detail, view, false)
}

/** Past the two seconds every notice is held for. */
const soon = () => Date.now() + 3_000

/** A change its recorded checks passed, without a reviewer: the final review opens with the next App read. */
async function passed(w: World) {
  const { task } = await planned(w)
  await draw(task, "plan", HTML("Plan"))
  const approved = await approve(w, task.slug)
  return finish(w, unwrap(await advance(w.ctx, approved, "tasks_complete")))
}

/** The task's code is written and checked: its final review is open. */
async function finish(w: World, verify: Task) {
  await patchReadme(w.ctx, verify, { base: await w.git("rev-parse", "HEAD") })
  await writeFile(join(w.cwd, "app.ts"), "export const one = 2\n")
  const built = await w.load(verify.slug)
  for (const { n } of await doneMeansOf(w.ctx, built))
    unwrap(await provePoints(w.ctx, built, { points: [n], command: "true" }))
  unwrap(await openReview(w.ctx, built))
  unwrap(await taskDetail(w.ctx, idOf(w, verify)))
  return w.load(verify.slug)
}

/** The start `artifact new page-<stop>` writes: the agent has begun the page, nothing is drawn yet. */
const begin = (task: Task, stop: string) =>
  draw(task, stop, "<!doctype html><html><body><main><h1></h1></main></body></html>")

describe("the last stop", () => {
  test.concurrent("while the result page is drawn the review is open and nobody is called; then once", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    const agent = await agentOf(w, task)
    await agent.draws()
    const before = await surfaces(w, task, soon())
    expect(before.says).toEqual(every(false))
    expect(before.detail.stops?.verify?.state).toBe("open")
    expect(before.detail.gate).toMatchObject({ target: "final", decision: "pending" })
    expect(before.detail.action).toBe("final")
    expect(shellStatus(before.row, soon())).toMatchObject({
      state: "working",
      doing: "checking the change",
    })
    expect(statusOf(before.row, soon()).row.words).toStartWith("Checking")
    // The page's first line says what goes on; the header says nothing beside it.
    expect(headerLine(before.detail)).toBe("")
    // The App shows the plain document under its own line while the stop reads as worked on.
    expect(stepIsWorking(before.detail, soon())).toBe(true)

    await draw(task, "verify", HTML("Result"), Date.now() + 5_000)
    const after = await surfaces(w, task, soon())
    expect(after.says).toEqual(every(true))
    expect(headerLine(after.detail)).toStartWith("ready for your review")
    // Its page leads with the agent while it works, then with where to approve; in the App the header asks.
    expect(resultLead(inOwnAgent(before.detail))?.words).toStartWith("It can still change.")
    expect(resultLead(inOwnAgent(after.detail))).toMatchObject({
      title: "The result is ready for your approval",
      words: expect.stringContaining("Approve it or ask for changes in "),
    })
    expect(resultLead({ ...after.detail, answers: "app", approvals: "app" })).toBeNull()
    const first = liveNoticesFor(new Set(), [after.row], soon())
    expect(first.notices.map(({ title }) => title)).toEqual([`${task.title} needs your review`])
    expect(liveNoticesFor(first.seen, [after.row], soon()).notices).toEqual([])
    // Claude Code asks by its own call: until then the finished page says that it is still at work.
    const signals = after.detail.live?.signals
    if (!signals) throw new Error("No agent")
    const claude = { ...signals, agent: "claude-code" }
    const drawn = { ...after.detail, live: { ...after.detail.live, signals: claude } } as TaskDetail
    expect(resultLead(inOwnAgent(drawn))).toMatchObject({
      state: "working",
      title: "Claude Code is still working on the result",
    })
    // Somebody it sent still reads the change: it has not asked, so nothing asks for it or takes it back.
    const reader = { agent_id: "r1", agent_type: "reviewer" }
    await agent.hook("SubagentStart", reader)
    await agent.ends()
    expect(await called(w, task)).toBe(false)
    const read = await surfaces(w, task, soon())
    expect(resultLead(inOwnAgent(read.detail))?.title).toBe("The change is being reviewed")
    await agent.hook("SubagentStop", reader)
    await agent.ends()
    expect(await called(w, task)).toBe(true)
    // It goes on with a small remark and stands still for a permission: that comes before the approval.
    await agent.asksPermission()
    const { detail } = await surfaces(w, task, soon())
    expect(resultLead(inOwnAgent(detail))?.title).toEndWith("asks for your permission")
  })

  test.concurrent("while the change is checked again the review stays open and nobody is called", async () => {
    const w = await world()
    const task = await passed(w)
    await draw(task, "verify", HTML("Result"), Date.now() + 5_000)
    expect(await called(w, task)).toBe(true)
    const agent = await agentOf(w, task)
    await writeFile(join(w.cwd, "app.ts"), "export const one = 3\n")
    await agent.runs("bun test")
    const during = await surfaces(w, task, soon())
    expect(during.says).toEqual(every(false))
    expect(during.detail.verifyMode).toBe("rechecking")
    expect(during.detail.stops?.verify?.state).toBe("open")
    expect(during.detail.gate).toMatchObject({ target: "final", decision: "pending" })
    expect(headerLine(during.detail)).toBe("")
    // Its turn is over, and somebody it sent still reads the change.
    await agent.hook("SubagentStart", { agent_id: "r1", agent_type: "reviewer" })
    await agent.ends()
    expect((await surfaces(w, task, soon())).says).toEqual(every(false))
    await agent.runs("bun test")
    // A question still reaches them.
    await showQuestion(w.ctx, task, { id: "q1", question: "Keep it?", choices: ["Yes", "No"] })
    expect(await called(w, task)).toBe(true)
  })

  test.concurrent("a change that moved after its review calls while nobody works on it", async () => {
    const w = await world()
    const task = await passed(w)
    await draw(task, "verify", HTML("Result"), Date.now() + 5_000)
    const other = await createTask(w.ctx, w.repo, "Sort the list")
    await writeFile(join(w.cwd, "app.ts"), "export const one = 3\n")
    const edit = { key: "other", task: other.slug, cwd: w.cwd, paths: ["app.ts"] }
    await recordEdits(w.ctx, { repo: w.repo, ...edit })
    const proven = ({ detail }: Awaited<ReturnType<typeof surfaces>>) =>
      new Set(detail.stops?.verify?.proof.map(({ words }) => words))
    // Nobody ever reported on it.
    const alone = await surfaces(w, task, soon())
    expect(alone.detail.verifyMode).toBe("rechecking")
    expect(alone.detail.stops?.verify?.facts?.words).toContain(
      "Another task in this folder, “Sort the list”, changed app.ts since the checks",
    )
    expect(proven(alone)).toEqual(new Set(["Not shown"]))
    expect(alone.says).toEqual(every(true))
    expect(headerLine(alone.detail)).toBe("changed since the review")
    const terminal = Bun.spawn(["sleep", "120"])
    const agent = await agentOf(w, task, terminal.pid)
    await agent.runs("bun test")
    expect(await called(w, task)).toBe(false)
    expect(proven(await surfaces(w, task))).toEqual(new Set(["Being checked"]))
    // Its turn is over, then it works again, then its window is closed.
    await agent.ends()
    expect((await surfaces(w, task, soon())).says).toEqual(every(true))
    await agent.runs("bun test")
    expect(await called(w, task)).toBe(false)
    terminal.kill()
    await terminal.exited
    const left = await surfaces(w, task, soon())
    // The header names the recheck it left undone, with the way to go on.
    expect(left.says).toEqual({ ...every(true), header: false })
    expect(shellStatus(left.detail, soon()).state).toBe("stopped")
  })

  test.concurrent("changes asked for without a word wait for the person once the agent asked which", async () => {
    const w = await world()
    const task = await passed(w)
    const agent = await agentOf(w, task)
    const gate = await readGate(w.ctx, task)
    if (gate === null) throw new Error("no gate")
    const pick = { item: undefined, pick: "Request changes", by: "chat" }
    expect(await applyGatePick(w.ctx, task, gate, pick)).toEqual({ ok: true, data: "recorded" })
    await agent.runs("bun run start")
    expect(await called(w, task)).toBe(false)
    await agent.ends()
    expect((await surfaces(w, task, soon())).says).toMatchObject({ home: true, sidebar: true })
    // A review opened since is past it: nothing is left unsaid that would let an agent stop unseen.
    expect(await requestUnsaid(w.ctx, task)).toBe(true)
    await writeFile(
      join(task.runtimeDir, "gate.json"),
      JSON.stringify({ ...(await readGate(w.ctx, task)), decision: "pending" }),
    )
    expect(await requestUnsaid(w.ctx, task)).toBe(false)
  })

  test.concurrent("the Plan's page drawn again says nothing; words changed in the Plan do", async () => {
    const w = await world()
    const task = await passed(w)
    await draw(task, "plan", HTML("Plan, drawn again"))
    const verify = async () => {
      const { detail } = await surfaces(w, task, soon())
      return { mode: detail.verifyMode, words: detail.stops?.verify?.facts?.words }
    }
    const before = await verify()
    expect(before.mode).toBe("yours")
    expect(before.words).not.toContain("changed since")
    const plan = join(task.dir, "01-plan.md")
    const text = await w.ctx.fs.readFile(plan)
    await writeFile(plan, text.replace("## Summary\n", "## Summary\n\nAlso in French.\n"))
    const after = await verify()
    expect(after.mode).toBe("rechecking")
    expect(after.words).toContain("the Plan or its review changed since")
  })

  test.concurrent("Approve is taken while the page is still being drawn", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    await (await agentOf(w, task)).draws()
    const { detail } = await surfaces(w, task)
    const sent = await postGate(w.ctx, idOf(w, task), {
      decision: "approved",
      gateId: detail.gate?.id,
      revision: detail.gate?.revision,
      pageDigest: null,
    })
    expect(sent.ok).toBe(true)
  })

  test.concurrent("a page older than the code is drawn again before the person is called", async () => {
    const w = await world()
    const task = await passed(w)
    await draw(task, "verify", HTML("Too early"), Date.now() - 60_000)
    await (await agentOf(w, task)).draws()
    expect(await called(w, task)).toBe(false)
  })

  test.concurrent("an agent that ends its turn, dies, or waits for the decision calls them at once", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    const terminal = Bun.spawn(["sleep", "120"])
    const agent = await agentOf(w, task, terminal.pid)
    await agent.draws()
    expect(await called(w, task)).toBe(false)
    await agent.ends()
    expect((await surfaces(w, task, soon())).says).toEqual(every(true))

    // In the person's own terminal it hands over with `gate wait`.
    await agent.draws()
    expect(await called(w, task)).toBe(false)
    await agent.ends()
    await agent.runs("qualitylayer gate wait --json")
    expect(await called(w, task)).toBe(true)
    // The App never tells the wait as what the agent did.
    const { live } = (await surfaces(w, task)).row
    expect(JSON.stringify([live?.signals?.tool, live?.signals?.hook])).not.toContain("gate wait")

    await agent.ends()
    await agent.draws()
    expect(await called(w, task)).toBe(false)
    terminal.kill()
    await terminal.exited
    expect((await surfaces(w, task, soon())).says).toEqual(every(true))
  })

  test.concurrent("an agent that goes on with something else holds them no longer than the limit", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    // A long command: the agent counts as working well past the limit.
    await (await agentOf(w, task)).runs("bun run build")
    const { row } = await surfaces(w, task)
    const limit = Number(row.gate?.opened) + DRAWING_MAX_MS
    expect(await called(w, task, limit - 1_000)).toBe(false)
    expect((await surfaces(w, task, limit)).says).toEqual(every(true))
    // An App that got no news since turns by its own clock.
    expect(homeNeedsYou(row, limit - 1_000)).toBe(false)
    expect(homeNeedsYou(row, limit)).toBe(true)
  })

  test.concurrent("a permission prompt and a question call at once", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    const agent = await agentOf(w, task)
    await agent.asksPermission()
    expect(await called(w, task)).toBe(true)
    await agent.draws()
    expect(await called(w, task)).toBe(false)
    await showQuestion(w.ctx, task, { id: "q1", question: "Keep it?", choices: ["Yes", "No"] })
    const asked = await surfaces(w, task, soon())
    expect(asked.says).toMatchObject({ home: true, banner: true, cli: true })
  })

  test.concurrent("an agent whose turn ended with its question still waits, until its session is gone", async () => {
    const w = await world()
    const { task } = await planned(w)
    const terminal = Bun.spawn(["sleep", "120"])
    const agent = await agentOf(w, task, terminal.pid)
    const ask = { id: "q1", question: "Days or the date?", choices: ["Days", "Date"] }
    await waitForAnswer(w.ctx, task, unwrap(await showQuestion(w.ctx, task, ask)))
    await agent.ends()
    const phase = async () => {
      const { detail } = await surfaces(w, task)
      if (!detail.question) throw new Error("No question is open")
      const later = Date.now() + 60_000
      return phaseOf(detail.question, detail.questionWait, later, detail.live?.signals ?? null).kind
    }
    expect(await phase()).toBe("waiting")
    terminal.kill()
    await terminal.exited
    expect(await phase()).toBe("ended")
  })

  test.concurrent("a result nobody draws a page for calls at once, also while its agent is at work", async () => {
    const w = await world()
    const task = await passed(w)
    await (await agentOf(w, task)).draws()
    const { row, says } = await surfaces(w, task, soon())
    expect(row.pageDue).toBeUndefined()
    expect(says).toEqual(every(true))
  })
})

describe("the other stops", () => {
  test.concurrent("a Plan opened before its page calls once the page stands", async () => {
    const w = await world()
    const { task } = await planned(w)
    await begin(task, "plan")
    const agent = await agentOf(w, task)
    unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
    await agent.draws()
    const before = await surfaces(w, task, soon())
    expect(before.says).toEqual(every(false))
    expect(before.detail.stops?.plan?.state).toBe("open")
    await draw(task, "plan", HTML("Plan"))
    // The header names the agent's work while it goes on; everything that calls says "needs you".
    const { detail, says } = await surfaces(w, task, soon())
    const { header: _header, ...calls } = says
    expect(calls).toMatchObject({ home: true, sidebar: true, board: true, notice: true, cli: true })
    // The page no longer says that they are asked later: it names the agent that asks them.
    const lead = (at: TaskDetail) => {
      const view = stageView(at, "plan")
      return view && planNow(at, view, soon())
    }
    expect(lead(before.detail)?.words).toStartWith("It can still change.")
    expect(lead({ ...detail, answers: "app", approvals: "app" })).toBeNull()
    expect(lead({ ...detail, approvals: "terminal" })).toMatchObject({
      title: "The plan is ready for your approval",
      words: expect.stringContaining("Approve it or ask for changes in "),
    })
  })

  test.concurrent("a stage of the factory's own calls once its page stands, and its decision is open before", async () => {
    const w = await world()
    const bug = await reproduced(w)
    await begin(bug.task, "reproduce")
    const agent = await agentOf(w, bug.task)
    await bug.complete()
    await agent.draws()
    const before = await surfaces(w, bug.task, soon())
    expect(before.says).toEqual(every(false))
    expect(before.row.factory?.gate).toBeDefined()
    await draw(bug.task, "reproduce", HTML("Reproduced"))
    const after = await surfaces(w, bug.task, soon())
    expect(after.says).toMatchObject({ home: true, board: true, header: true, banner: true })
    expect(after.says).toMatchObject({
      track: true,
      herdr: true,
      cli: true,
      inbox: true,
      card: true,
    })
    // Codex ended its turn at the approval, which Home names: nothing waits in Codex itself.
    await agent.hook("Stop", { turn_id: "t1" })
    const { row } = await surfaces(w, bug.task, soon())
    const item = { key: "", title: "", since: 0, own: { task: row, group: undefined } }
    const action = { label: "", route: { view: "home" } } as const
    expect(ownWords({ ...item, action }, row, undefined, soon(), false)).toMatchObject({
      move: "Review Reproduce",
      work: "Review the reproduction and its red output.",
    })
    await rm(join(bug.task.dir, "artifacts"), { recursive: true })
    expect((await bug.decide("approved", null)).status).toBe(200)
  })

  test.concurrent("a Plan sent back is the agents' work, and no page is due", async () => {
    const w = await world()
    const { task } = await planned(w)
    const agent = await agentOf(w, task)
    unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
    unwrap(
      await record(w.ctx, await w.load(task.slug), "changes", { by: "cockpit", remark: "Shorter" }),
    )
    await agent.draws()
    expect((await surfaces(w, task)).row.pageDue).toBeUndefined()
  })

  test.concurrent("an approved Plan waits for its build until a session comes up for it", async () => {
    const w = await world()
    const { task } = await planned(w)
    const built = await approve(w, task.slug)
    const calls = async () => {
      const { home, cli, card, inbox } = (await surfaces(w, built, soon())).says
      return { home, cli, card, inbox }
    }
    expect(await calls()).toMatchObject({ home: true, cli: true })
    const purpose = { kind: "task", task: idOf(w, task) } as const
    createRun(w.ctx.home, { agent: "claude-code", cwd: w.cwd, idempotencyKey: "builds", purpose })
    expect(await calls()).toEqual({ home: false, cli: false, card: false, inbox: false })
    // Nor does a gate an earlier step left open call anybody while the agents build.
    const left = { target: "01-plan.md", opened: Date.now(), decision: "pending" }
    await writeFile(join(task.runtimeDir, "gate.json"), JSON.stringify(left))
    expect(await calls()).toMatchObject({ cli: false, card: false, inbox: false })
  })

  test.concurrent("an auto-approved Plan never waits, so no page is due", async () => {
    const w = await world()
    const { task } = await planned(w)
    const gates = { gate_mode: "autonomous" }
    await patchReadme(w.ctx, task, gates)
    await appendEvent(w.ctx, task, { event: "task_classified", ...gates })
    await (await agentOf(w, task)).draws()
    unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
    const { row } = await surfaces(w, task)
    expect(row.pageDue).toBeUndefined()
    expect(row.gate?.decision).toBe("approved")
  })
})

describe("the browser and the desktop, where no App page is open", () => {
  type Outcome = Awaited<ReturnType<Reach["open"]>>
  /** A screen that keeps what opened on it; `failing` is what happens to the first tries. */
  function screen(...failing: (Outcome | "no-url")[]) {
    const calls: string[] = []
    const reach: Reach = {
      url: async () => {
        if (failing[0] !== "no-url") return "http://127.0.0.1:1/#/task/x"
        failing.shift()
        return undefined
      },
      opensHere: () => true,
      open: async (_ctx, _url, what) => {
        await Bun.sleep(20)
        const failed = failing.shift()
        if (failed !== undefined && failed !== "no-url") return failed
        calls.push(what.body)
        return "opened"
      },
    }
    return { calls, reach, failing }
  }

  test.concurrent("a gate opened before its page opens nothing; the agent's hand-over does, once", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    const agent = await agentOf(w, task)
    await agent.draws()
    const { calls, reach } = screen()
    const held = await showStop(w.ctx, task, "review the finished change", reach)
    expect(held.words).toBe("The App opens for them once its page stands.")
    expect(calls).toEqual([])
    // It ends its turn, or waits for the decision: with or without a page they are called now.
    await makeHeldCall(w.ctx, task, reach)
    await makeHeldCall(w.ctx, task, reach)
    expect(calls).toEqual([`${task.title}: review the finished change`])
  })

  test.concurrent("two hand-overs at the same moment call once", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    await (await agentOf(w, task)).draws()
    const { calls, reach } = screen()
    await showStop(w.ctx, task, "review the finished change", reach)
    await Promise.all([1, 2, 3].map(() => makeHeldCall(w.ctx, task, reach)))
    expect(calls).toHaveLength(1)
  })

  test.concurrent("a call that did not arrive is made at the next hand-over, then never again", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    await (await agentOf(w, task)).draws()
    for (const failure of ["unknown", "no-browser", "no-url"] as const) {
      const { calls, reach, failing } = screen()
      await showStop(w.ctx, task, "review the finished change", reach)
      failing.push(failure)
      expect((await makeHeldCall(w.ctx, task, reach))?.words).toBeString()
      expect(calls).toEqual([])
      expect(await makeHeldCall(w.ctx, task, reach)).toBeNull()
      await makeHeldCall(w.ctx, task, reach)
      expect(calls).toHaveLength(1)
    }
  })

  test.concurrent("a page that stands but does not open is called for at the next hand-over", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    const { calls, reach } = screen("unknown")
    await showStop(w.ctx, task, "review the finished change", reach)
    expect(calls).toEqual([])
    await makeHeldCall(w.ctx, task, reach)
    await makeHeldCall(w.ctx, task, reach)
    expect(calls).toHaveLength(1)
  })

  test.concurrent("while the call does not arrive, the wait names what the person can open", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    await (await agentOf(w, task)).draws()
    await showStop(w.ctx, task, "review the finished change", screen().reach)
    // No App runs here, so the call cannot be made.
    const reply = unwrap(await waitGateCmd(w.ctx, task, ["--wait-seconds", "1"])) as {
      then_do: string
    }
    // Its page is still being drawn: the result in plain text, never the approved plan in its place.
    expect(reply.then_do).toContain("03-verify.md")
    expect(reply.then_do).toContain("gate wait --json")
  })

  test.concurrent("a call that did not arrive is not made for the stop after it", async () => {
    const w = await world()
    const { task } = await planned(w)
    await begin(task, "plan")
    unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
    const { calls, reach } = screen("unknown")
    await showStop(w.ctx, task, "read the Plan", reach)
    await approve(w, task.slug)
    const verify = unwrap(await advance(w.ctx, await w.load(task.slug), "tasks_complete"))
    await finish(w, verify)
    await makeHeldCall(w.ctx, await w.load(task.slug), reach)
    expect(calls).toEqual([])
  })

  test.concurrent("opened again with its page it calls at once, and nothing is left to call for", async () => {
    const w = await world()
    const task = await passed(w)
    await begin(task, "verify")
    await (await agentOf(w, task)).draws()
    const { calls, reach } = screen()
    await showStop(w.ctx, task, "review the finished change", reach)
    await draw(task, "verify", HTML("Result"), Date.now() + 5_000)
    expect((await showStop(w.ctx, task, "review the finished change", reach)).words).toContain(
      "open in their browser",
    )
    await makeHeldCall(w.ctx, task, reach)
    expect(calls).toHaveLength(1)
  })

  test.concurrent("a stop decided meanwhile is not called for any more", async () => {
    const w = await world()
    const { task } = await planned(w)
    await begin(task, "plan")
    unwrap(await open(w.ctx, await w.load(task.slug), "01-plan.md"))
    await (await agentOf(w, task)).draws()
    const { calls, reach } = screen()
    await showStop(w.ctx, task, "read the Plan", reach)
    unwrap(await record(w.ctx, await w.load(task.slug), "approved", { by: "cockpit", force: true }))
    await makeHeldCall(w.ctx, await w.load(task.slug), reach)
    expect(calls).toEqual([])
  })
})
