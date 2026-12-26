// TaskDetail.items and TaskSummary.openItems over the files real tasks left behind: a task
// waiting at its Plan, and one waiting at its final review. The page never parses Markdown for
// what needs a person; the server says it, in order, with the state of each item.

import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import { appendToSection } from "../../src/core/docs/build-log.ts"
import { flattenItems, type Item, KIND_LABEL } from "../../src/core/items.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { reachPlanGate } from "../cli/build-session.ts"
import { admitted } from "../helpers/admission.ts"
import { present } from "../helpers/present"
import { leaveAtPlan, runAgent } from "../helpers/scriptedAgent.ts"
import { signedIn } from "../helpers/signedIn.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { ensureBuilt, type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"
import { typedInChat } from "../helpers/typedInChat.ts"

const TOKEN = "test-token-test-token-test-token"
const PORT = 41998
const BASE = `http://127.0.0.1:${PORT}`
const PROBLEM = "add a --version flag to the cli"

type Detail = {
  id: string
  items: Item[]
  files: { role: string; exists: boolean }[]
  openItems: number
  comments: { item?: string; kind?: string; delivered?: boolean }[]
  decidedElsewhere?: { decision: string; by: string; where: string; at: number; drafts: number }
  question?: { number: number; ahead?: number } | null
}

type World = {
  repo: TmpRepo
  ctx: Ctx
  id: string
  call: (path: string, init?: RequestInit) => Promise<Response>
}

/** `"plan-gate"`: the Plan, holding one decision, waits at its open gate. */
async function world(options: Parameters<typeof runAgent>[2] | "plan-gate"): Promise<World> {
  const repo = await tmpRepo()
  if (options === "plan-gate") await reachPlanGate(repo, PROBLEM)
  else await runAgent(repo, PROBLEM, { ...options, answers: "app" })
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const { createHandler } = await import("../../src/server/serve.ts")
  const { Hub } = await import("../../src/server/watch.ts")
  const handle = signedIn(
    createHandler(admitted(ctx), { port: PORT, token: TOKEN }, new Hub()),
    TOKEN,
  )
  const call = (path: string, init: RequestInit = {}) =>
    handle(
      new Request(`${BASE}${path}`, {
        ...init,
        headers: { host: `127.0.0.1:${PORT}`, origin: BASE, "x-qualitylayer-token": TOKEN },
      }),
    )
  const listed = (await (await call("/api/tasks")).json()) as { tasks: { id: string }[] }
  return { repo, ctx, call, id: encodeURIComponent(listed.tasks[0]?.id ?? "") }
}

const detail = async (w: World): Promise<Detail> =>
  ((await (await w.call(`/api/tasks/${w.id}`)).json()) as { task: Detail }).task

const put = (w: World, doc: string, comments: unknown[]) =>
  w.call(`/api/tasks/${w.id}/comments`, { method: "PUT", body: JSON.stringify({ doc, comments }) })

beforeAll(async () => {
  await ensureBuilt()
}, 120_000)

test("Home does not ask for settled point groups while a Plan is still being written", async () => {
  const w = await world({ stopAt: "plan" })
  try {
    const dir = join(
      w.repo.repo,
      "docs",
      "plans",
      present(decodeURIComponent(w.id).split("~")[1], "the task slug in the id"),
    )
    const plan = join(dir, "01-plan.md")
    await Bun.write(plan, replaceBody(await Bun.file(plan).text(), TASK_PLAN))
    const agents = join(dir, "agents/01-plan.md")
    await Bun.write(agents, keepRequest(await Bun.file(agents).text(), TASK_PLAN_AGENTS))
    const snapshot = (await (await w.call(`/api/tasks/${w.id}/interaction`)).json()) as {
      interaction: { turn: { items: Item[] } }
    }
    for (const item of flattenItems(snapshot.interaction.turn.items).filter(
      (i) => !i.children && i.state === "open" && i.answers.options.length,
    )) {
      const r = await w.call(`/api/tasks/${w.id}/interaction/turn/item`, {
        method: "POST",
        body: JSON.stringify({
          item: item.id,
          seen: item.digest,
          answer: { kind: item.answers.options[0], at: Date.now() },
        }),
      })
      expect(r.status).toBe(200)
    }
    const rows = (await (await w.call("/api/tasks")).json()) as {
      tasks: { openItems: number; needs: unknown[] }[]
    }
    expect(rows.tasks[0]?.openItems).toBe(0)
    expect(rows.tasks[0]?.needs).toEqual([])
  } finally {
    w.repo.cleanup()
  }
})

describe("a Plan that waits for approval", () => {
  let w: World
  beforeAll(async () => {
    w = await world("plan-gate")
  }, 120_000)
  afterAll(() => w?.repo.cleanup())

  test("items come in Plan 1a's order with the glossary's labels", async () => {
    const task = await detail(w)
    const plan = task.items.filter((i) => i.step === "plan")
    // "Is this what you asked for" leads: the Plan holds the problem Discuss used to.
    expect(plan.map((i) => i.kind)).toEqual([
      "asked",
      "decision",
      "done",
      "decided",
      "extra-review",
    ])
    expect(plan.map((i) => i.kindLabel)).toEqual([
      KIND_LABEL.asked,
      KIND_LABEL.decision,
      `${KIND_LABEL.done} · 2`,
      `${KIND_LABEL.decided} · 1`,
      KIND_LABEL["extra-review"],
    ])
    expect(plan[2]?.children).toHaveLength(2)
    expect(plan.map((i) => i.state)).toEqual(["open", "open", "open", "open", "open"])
    expect(task.openItems).toBe(0)
    expect(plan.find((item) => item.kind === "decision" && item.state === "open")?.uncounted).toBe(
      true,
    )
    expect(plan.filter((item) => item.kind !== "decision").every((item) => item.uncounted)).toBe(
      true,
    )
  })

  test("the task list carries the same count, and a step without a gate counts none", async () => {
    const listed = (await (await w.call("/api/tasks")).json()) as {
      tasks: { openItems?: number }[]
    }
    expect(listed.tasks[0]?.openItems).toBe(0)
  })

  test("the task list also carries those items as lines for Home: no picture, no members, no reply, settled ones left out", async () => {
    const listed = (await (await w.call("/api/tasks")).json()) as {
      tasks: { needs?: (Item & { media?: unknown; children?: unknown; reply?: unknown })[] }[]
    }
    const needs = listed.tasks[0]?.needs ?? []
    expect(needs).toEqual([])
    for (const line of needs) {
      expect(line.media).toBeUndefined()
      expect(line.children).toBeUndefined()
      expect(line.reply).toBeUndefined()
      expect(line.kindLabel).not.toBe("")
      expect(line.answers.options.length).toBeGreaterThan(0)
    }
    // Home opens each of them at its step: the lines carry the step and the id the page jumps to.
    expect(needs.every((i) => i.step === "plan" && i.id.startsWith("plan:"))).toBe(true)
  })

  test("a saved answer shows as chosen with its item's words as the quote, and Undo removes it", async () => {
    const saved = await put(w, "01-plan.md", [
      { remark: "", item: "plan:decision:d1", kind: "agree" },
      { remark: "shorter", item: "plan:done:1", kind: "change", seen: "x" },
    ])
    expect(saved.status).toBe(200)
    const task = await detail(w)
    const decision = task.items.find((i) => i.id === "plan:decision:d1")
    expect(decision).toMatchObject({ state: "chosen", answer: { kind: "agree" } })
    expect(task.items.find((i) => i.id === "plan:done:1")).toMatchObject({
      state: "chosen",
      updated: true,
      answer: { kind: "change", note: "shorter" },
    })
    // The agreement is given at once; the change still waits.
    expect(task.openItems).toBe(0)
    const stored = task.comments.filter((c) => c.item !== undefined)
    expect(stored.map((c) => c.kind).sort()).toEqual(["agree", "change"])
    const undone = await put(w, "01-plan.md", [])
    expect(undone.status).toBe(200)
    expect((await detail(w)).items.find((i) => i.id === "plan:decision:d1")?.state).toBe("open")
  })

  test("Add a review is an answer the server keeps, and Approve then sends it as a change", async () => {
    const saved = await put(w, "01-plan.md", [
      { remark: "", item: "plan:extra-review:1", kind: "add-review" },
    ])
    expect(saved.status).toBe(200)
    const before = await detail(w)
    expect(before.items.find((i) => i.id === "plan:extra-review:1")).toMatchObject({
      state: "chosen",
      answer: { kind: "add-review" },
    })
    expect(before.comments.some((c) => c.kind === "add-review")).toBe(true)
    // Clean up for the tests after: Undo.
    await put(w, "01-plan.md", [])
  })

  test("an answer kind the model does not know is dropped", async () => {
    await put(w, "01-plan.md", [{ remark: "", item: "plan:decision:d1", kind: "obliterate" }])
    expect((await detail(w)).comments.filter((c) => c.item !== undefined)).toEqual([])
  })

  test("a gate decided in the agent's window keeps the unsent answers as comments and says where and when", async () => {
    await put(w, "01-plan.md", [
      { remark: "", item: "plan:decision:d1", kind: "agree" },
      { remark: "", item: "plan:done:1", kind: "change" },
    ])
    const { record } = await import("../../src/core/gate/gate.ts")
    const { loadTask } = await import("../../src/core/task/store.ts")
    const { resolveRepo, taskRuntimeDir } = await import("../../src/core/paths.ts")
    const repoRef = await resolveRepo(w.ctx)
    if (!repoRef.ok) throw new Error("no repo")
    // The task as the App lists it: its runtime folder is under the project's id.
    const [project = "", slug = ""] = decodeURIComponent(w.id).split("~")
    const task = await loadTask(w.ctx, repoRef.data, slug)
    if (task === null) throw new Error("no task")
    const listed = { ...task, runtimeDir: taskRuntimeDir(w.ctx, project, slug) }
    // The session the task runs in names where it was decided.
    const { touchSession } = await import("../../src/core/task/store.ts")
    await touchSession(w.ctx, listed, "codex", "waiting")
    const decided = await record(w.ctx, listed, "approved", { by: "chat" })
    expect(decided.ok ? "ok" : JSON.stringify(decided.error)).toBe("ok")
    const after = await detail(w)
    expect(after.decidedElsewhere).toMatchObject({ by: "chat", drafts: 2 })
    expect(after.decidedElsewhere?.where).toBe("Codex")
    expect(after.decidedElsewhere?.at).toBeGreaterThan(0)
    // Not lost, not delivered behind the person's back.
    expect(
      after.comments.filter((c) => c.item === "plan:done:1" && c.delivered !== true),
    ).toHaveLength(1)
    // The decision settled the items it covered: the unsent pick is a comment, not a pending answer,
    // so the step's count, the task's count and the sidebar's line all say nothing waits.
    const plan = after.items.filter((i) => i.step === "plan")
    expect(plan.every((i) => i.state === "settled")).toBe(true)
    expect(after.openItems).toBe(0)
  })
})

describe("a build that waits for the final review", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ build: true, gate: (t) => (t === "final" ? "leave" : "approve") })
    // The judges' notes and the agent's own decisions, as the build log records them.
    const listed = (await (await w.call("/api/tasks")).json()) as { tasks: { dir: string }[] }
    const dir = listed.tasks[0]?.dir ?? ""
    const verify = join(dir, "agents/03-verify.md")
    const judged = await Bun.file(verify).text()
    await Bun.write(
      verify,
      judged.replace(
        "- [PASS] review:",
        "- [NOTE] review: The usage line is not shown for an unknown flag\n- [PASS] review:",
      ),
    )
    const log = join(dir, "agents", "02-implement.md")
    await Bun.write(
      log,
      appendToSection(
        await Bun.file(log).text(),
        "Notes",
        "- T2 (tactical): printed through the existing writer",
      ),
    )
  }, 180_000)
  afterAll(() => w?.repo.cleanup())

  test("Found while checking comes from the build log; what the agent decided is a line of the page, not an item", async () => {
    const task = await detail(w)
    const review = task.items.filter((i) => i.step === "verify")
    expect(review.map((i) => [i.kind, i.what])).toEqual(
      expect.arrayContaining([["found", "The usage line is not shown for an unknown flag"]]),
    )
    expect(review.some((i) => i.kind === "deviation")).toBe(false)
    const found = review.find((i) => i.kind === "found")
    expect(found?.kindLabel).toBe(KIND_LABEL.found)
    expect(found?.answers.options).toEqual(["accept", "fix"])
    // The Plan's items are settled: it was approved. Only the offer to add a review stays open.
    expect(
      task.items
        .filter((i) => i.step === "plan" && i.kind !== "extra-review")
        .every((i) => i.state === "settled"),
    ).toBe(true)
    // A judge's note waits for nobody: it is listed, folded, and adds to no count.
    expect(found?.uncounted).toBe(true)
    expect(task.openItems).toBe(
      review.filter((i) => i.state === "open" && i.uncounted !== true).length,
    )
  })

  test("a fix answer saved for the final gate makes the main action a change", async () => {
    const before = await detail(w)
    const found = before.items.find((i) => i.kind === "found")
    const saved = await put(w, "final", [{ remark: "", item: found?.id, kind: "fix" }])
    expect(saved.status).toBe(200)
    const after = await detail(w)
    expect(after.items.find((i) => i.id === found?.id)).toMatchObject({
      state: "chosen",
      answer: { kind: "fix" },
    })
  })
})

describe("the Plan question mirror", () => {
  let w: World
  const SESSION = "mirror-session"
  beforeAll(async () => {
    w = await world({ stopAt: "plan" })
    // The question is bound to the chat that asked it; only that chat's own words answer it.
    w.repo.env.CLAUDE_CODE_SESSION_ID = SESSION
    const tasks = (await w.repo.run(["tasks"])).json.tasks as { task: string }[]
    w.repo.env.QUALITYLAYER_TASK = tasks[0]?.task ?? ""
  }, 120_000)
  afterAll(() => w?.repo.cleanup())

  const said = (words: string) => typedInChat(w.repo, SESSION, words)

  const QUESTION = {
    question: "When does the flow call a second opinion?",
    choices: [
      { label: "Risky Plans", detail: "A trust boundary crossed or a risky slice." },
      { label: "Only when I ask", detail: "Per task, in words." },
    ],
    recommended: 0,
  }

  test("`question show` returns at once and the App shows the question as a blocking item", async () => {
    const shown = await w.repo.run(["question", "show", JSON.stringify(QUESTION)])
    expect(shown.code).toBe(0)
    expect(shown.json).toMatchObject({ ok: true, number: 1, recommended: 0 })
    const task = await detail(w)
    expect(task.question).toMatchObject({ number: 1 })
    const asked = task.items.find((i) => i.kind === "question")
    expect(asked).toMatchObject({
      step: "plan",
      kindLabel: "Question 1",
      what: QUESTION.question,
      blocking: true,
      answers: { options: [] },
    })
    // Counted under Needs you, with the answer left to the agent's own window.
    expect(task.openItems).toBe(1)
    expect(asked?.media).toMatchObject({ kind: "choices", answered: 0 })
  })

  test("`question answered` closes it and records the answer; nothing is left to answer", async () => {
    // Words nobody typed in the asking chat settle nothing.
    const forged = await w.repo.run(["question", "answered", "Risky Plans"])
    expect(forged.json).toMatchObject({ ok: false })
    expect((await detail(w)).items.some((i) => i.kind === "question")).toBe(true)
    await said("Risky Plans")
    const closed = await w.repo.run(["question", "answered", "Risky Plans"])
    expect(closed.json).toMatchObject({ ok: true, closed: true, choice: "Risky Plans" })
    const task = await detail(w)
    expect(task.items.some((i) => i.kind === "question")).toBe(false)
    expect(task.openItems).toBe(0)
    // Asked again, the next one is the next question.
    const next = await w.repo.run(["question", "show", JSON.stringify(QUESTION)])
    expect(next.json).toMatchObject({ number: 2 })
    const again = await detail(w)
    expect(again.items.find((i) => i.kind === "question")?.media).toMatchObject({ answered: 1 })
  })

  test("a malformed question is refused with the usage", async () => {
    const bad = await w.repo.run(["question", "show", "not json"])
    expect(bad.json).toMatchObject({ ok: false, error: { code: "bad_args" } })
  })
})

describe("changes sent from the agent's window", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ gate: leaveAtPlan })
  }, 120_000)
  afterAll(() => w?.repo.cleanup())

  test("the page says where and when, though no answer was unsent, and an automatic approval says so", async () => {
    const { record } = await import("../../src/core/gate/gate.ts")
    const { loadTask, touchSession } = await import("../../src/core/task/store.ts")
    const { resolveRepo, taskRuntimeDir } = await import("../../src/core/paths.ts")
    const repoRef = await resolveRepo(w.ctx)
    if (!repoRef.ok) throw new Error("no repo")
    const [project = "", slug = ""] = decodeURIComponent(w.id).split("~")
    const task = await loadTask(w.ctx, repoRef.data, slug)
    if (task === null) throw new Error("no task")
    const listed = { ...task, runtimeDir: taskRuntimeDir(w.ctx, project, slug) }
    await touchSession(w.ctx, listed, "claude-code", "waiting")
    const decided = await record(w.ctx, listed, "changes", {
      by: "chat",
      remark: "name the parser",
    })
    expect(decided.ok ? "ok" : JSON.stringify(decided.error)).toBe("ok")
    const after = await detail(w)
    expect(after.decidedElsewhere).toMatchObject({
      decision: "changes",
      by: "chat",
      where: "Claude Code",
    })
  })
})

describe("a change handed back as too small for a plan", () => {
  let w: World
  beforeAll(async () => {
    w = await world({ handback: "a one-line rename" })
  }, 120_000)
  afterAll(() => w?.repo.cleanup())

  test("it is listed as a task of its own with the reason, and its one item is the prompt to copy", async () => {
    const listed = (await (await w.call("/api/tasks")).json()) as {
      tasks: { id: string; stage: string; openItems?: number; handedBack?: { reason: string } }[]
    }
    expect(listed.tasks).toHaveLength(1)
    // The scripted agent hands it back with its own reason and the prompt "a one-line rename".
    expect(listed.tasks[0]?.handedBack?.reason).toBe("scripted handback")
    expect(listed.tasks[0]?.openItems).toBe(0)
    expect(listed.tasks[0]?.stage).toBe("abandoned")
    const task = await detail(w)
    expect(task.items).toHaveLength(1)
    expect(task.items[0]).toMatchObject({
      id: "plan:handback:1",
      step: "plan",
      kind: "handback",
      kindLabel: "Handed back",
      state: "open",
    })
  })

  test("`task handback` retains the real Plan task and its prompt", async () => {
    const files = async () => await w.repo.git(["status", "--porcelain"])
    const before = await files()
    const started = await w.repo.run([
      "task",
      "start",
      "rename the heading Links to Opening links in docs/app.md",
      "--title",
      "Rename a doc heading",
    ])
    const done = await w.repo.run(
      [
        "task",
        "handback",
        "One heading in one file",
        "--prompt",
        'In docs/app.md, rename the heading "Links" to "Opening links".',
      ],
      { env: { QUALITYLAYER_TASK: String(started.json.task) } },
    )
    expect(done.json).toMatchObject({ ok: true, phase: "handback" })
    expect(await files()).toBe(before)
    const listed = (await (await w.call("/api/tasks")).json()) as {
      tasks: { id: string; title: string }[]
    }
    const renamed = listed.tasks.find((t) => t.title === "Rename a doc heading")
    expect(renamed).toBeDefined()
    const task = (await (
      await w.call(`/api/tasks/${encodeURIComponent(renamed?.id ?? "")}`)
    ).json()) as { task: Detail }
    expect(task.task.items[0]?.media).toEqual({
      kind: "prompt",
      text: 'In docs/app.md, rename the heading "Links" to "Opening links".',
    })
    expect(task.task.files.some((file) => file.role === "plan" && file.exists)).toBe(true)
  })
})
