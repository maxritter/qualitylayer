import { afterAll, test } from "bun:test"
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { questionCmd } from "../../src/cli/commands/question.ts"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { agentFileOf, NAMES } from "../../src/core/docs/names.ts"
import { open, record } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { handleOf, type ReviewRun } from "../../src/core/review/cross.ts"
import { answerBatch, askBatch } from "../../src/core/task/question-batch.ts"
import { createTask, readmePath } from "../../src/core/task/store.ts"
import { licensedExpect as expect } from "../helpers/licensedExpect.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"

const bin = mkdtempSync(join(tmpdir(), "ql-review-handoff-"))
const forbidden = join(bin, "provider-was-started")
for (const name of ["claude", "codex"]) {
  const file = join(bin, name)
  writeFileSync(file, `#!/bin/sh\necho forbidden > "${forbidden}"\nexit 95\n`)
  chmodSync(file, 0o755)
}
afterAll(() => rmSync(bin, { recursive: true, force: true }))

async function planning(working: "claude-code" | "codex") {
  const mem = memCtx({ env: { HOME: "/home/test", PATH: bin, QUALITYLAYER_NO_COCKPIT: "1" } })
  const ref = await resolveRepo(mem.ctx)
  if (!ref.ok) throw new Error(ref.error.message)
  const task = await createTask(mem.ctx, ref.data, "review handoff fixture", { answers: "app" })
  task.overrides = ["+second-opinion"]
  // The Plan and its agents' file, written over what the task started with.
  await mem.ctx.fs.writeFile(
    readmePath(task),
    replaceBody(await mem.ctx.fs.readFile(readmePath(task)), TASK_PLAN),
  )
  const agents = join(task.dir, agentFileOf("plan"))
  await mem.ctx.fs.writeFile(
    agents,
    keepRequest(await mem.ctx.fs.readFile(agents), TASK_PLAN_AGENTS),
  )
  await mem.ctx.fs.writeFile("/repo/src/main.ts", "// fixture")
  await mem.ctx.fs.writeFile("/repo/scripts/build.ts", "// fixture")
  await mem.ctx.fs.mkdir("/home/test/.claude")
  await mem.ctx.fs.mkdir("/home/test/.codex")
  await mem.ctx.fs.writeFile(
    join(mem.ctx.home, "config.json"),
    JSON.stringify({
      ...DEFAULT_CONFIG,
      secondOpinion: { ...DEFAULT_CONFIG.secondOpinion, enabled: true },
    }),
  )
  await mem.ctx.fs.writeFile(
    join(task.runtimeDir, "session.json"),
    JSON.stringify({ agent: working }),
  )
  const by = working === "claude-code" ? "codex" : "claude-code"
  const run: ReviewRun = {
    point: "plan",
    by,
    name: by === "codex" ? "Codex" : "Claude Code",
    model: "fixture-model",
    state: "running",
    started: mem.clock.now(),
    pid: process.pid,
  }
  const path = join(task.runtimeDir, "review-plan.json")
  await mem.ctx.fs.writeFile(path, JSON.stringify(run))
  return { mem, task, run, path }
}

for (const working of ["claude-code", "codex"] as const)
  test(`${working}'s named independent reviewer is agent work until findings are processed`, async () => {
    const { mem, task, run, path } = await planning(working)
    const target = NAMES.plan
    const opened = await open(mem.ctx, task, target)
    if (!opened.ok) throw new Error(opened.error.message)
    expect(opened.data.reviews?.[0]).toMatchObject({
      by: run.by,
      name: run.name,
      started: run.started,
      state: "running",
      status: `${run.name} is reviewing`,
    })
    expect(opened.data.message).toContain(`${run.name} is reviewing the Plan`)
    expect(opened.data.message).not.toContain("🔔 Your turn: open the QualityLayer App")
    expect(JSON.parse(await mem.ctx.fs.readFile(join(task.runtimeDir, "gate.json"))).waitsFor).toBe(
      "plan",
    )
    await mem.ctx.fs.writeFile(
      path,
      JSON.stringify({ ...run, state: "done", ended: mem.clock.now(), findings: 1 }),
    )
    await mem.ctx.fs.writeFile(
      join(task.dir, "reviews", "plan.md"),
      "1. Check the boundary.\nAnswer: Taken · Boundary checked.\n",
    )
    const reopened = await open(mem.ctx, task, target)
    if (!reopened.ok) throw new Error(reopened.error.message)
    expect(reopened.data.message).toContain("ready for the person in the App")
    expect(
      JSON.parse(await mem.ctx.fs.readFile(join(task.runtimeDir, "gate.json"))).waitsFor,
    ).toBeUndefined()
    expect(reopened.data.chat_review).toEqual([])
    expect(task.stage).toBe("plan")
    expect(existsSync(forbidden)).toBe(false)
  })

test("failed and timed-out reviews report named status without deciding a gate", () => {
  for (const state of ["failed", "timed_out"] as const) {
    const handle = handleOf(
      { dir: "/fixture" },
      { point: "verify", by: "codex", name: "Codex", model: "fixture", state, started: 1 },
    )
    expect(handle.status).toContain("Codex")
    expect(handle.instructions).toContain("not an approval")
    // `review wait` is gone: the one way to wait for the other agent's review.
    expect(handle.wait).toBe("qualitylayer wait --for review")
  }
})

test("the Plan handoff describes reading while the existing late-answer lock changes", async () => {
  const { mem, task, run, path } = await planning("claude-code")
  await mem.ctx.fs.writeFile(
    path,
    JSON.stringify({ ...run, state: "done", ended: mem.clock.now(), findings: 1 }),
  )
  await mem.ctx.fs.writeFile(
    join(task.dir, "reviews/plan.md"),
    "1. Keep the boundary.\n   Answer: Kept · the existing boundary remains.\n",
  )
  expect(
    (
      await askBatch(mem.ctx, task, {
        id: "late-handoff",
        questions: [
          {
            id: "keep-boundary",
            question: "Keep the boundary?",
            choices: ["Keep", "Change"],
            recommended: 0,
            points: [1],
            late: true,
          },
        ],
      })
    ).ok,
  ).toBe(true)
  expect(
    (await answerBatch(mem.ctx, task, { batch: "late-handoff", id: "keep-boundary", choice: 0 }))
      .ok,
  ).toBe(true)
  const opened = await gateCmd(mem.ctx, ["open", "plan"])
  expect(opened.ok).toBe(true)
  if (!opened.ok) return
  const data = opened.data as { message: string; presentation: { planHandoff: string } }
  expect(data.message).toContain("Approve stays locked")
  expect(data.presentation.planHandoff).toBe(
    "Your turn: open QualityLayer to read the Plan, or mark what should change.",
  )
  expect(data.presentation.planHandoff).not.toMatch(/approve|build here/i)
  expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(false)
  expect((await questionCmd(mem.ctx, ["poll", "--batch", "late-handoff", "--json"])).ok).toBe(true)
  expect(
    (
      await questionCmd(mem.ctx, [
        "reply",
        "keep-boundary",
        "--text",
        "Kept the boundary as the person chose.",
      ])
    ).ok,
  ).toBe(true)
  const ready = await gateCmd(mem.ctx, ["open", "plan"])
  expect(ready.ok).toBe(true)
  if (!ready.ok) return
  expect((ready.data as { presentation: { planHandoff: string } }).presentation.planHandoff).toBe(
    "Your turn: open QualityLayer to read the Plan, or mark what should change.",
  )
  expect((await record(mem.ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
  expect(existsSync(forbidden)).toBe(false)
})
