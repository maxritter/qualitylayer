// What stops a decision that no longer fits: the Plan edited while it is saved, a review replaced by a
// newer one, a write that fails in the middle, and words or picks in a chat with more than one review.

import { describe, expect, test } from "bun:test"
import { readFactoryPin, writeFactoryPin } from "../../src/core/factory-runtime/pin-store.ts"
import { type GateFile, open, readGate, saveDecision, settle } from "../../src/core/gate/gate.ts"
import { recordChatApproval } from "../../src/core/gate/gate-chat-approval.ts"
import {
  matchDirectChatReview,
  verifyDirectPickTarget,
} from "../../src/core/gate/gate-direct-pick.ts"
import { writeGate } from "../../src/core/gate/gate-types.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { recordPrompt } from "../../src/core/task/prompts.ts"
import { createTask, patchReadme, readmePath, type Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { planUpgradeWorld } from "../helpers/answer-upgrade.ts"

const PLAN = "01-plan.md"
const SESSION = "guard-session"

/** A task whose Plan waits for the person. */
async function waiting(env: Record<string, string> = {}) {
  const w = await planUpgradeWorld(env)
  await bindSession(w.ctx, w.task)
  const opened = await open(w.ctx, w.task, PLAN)
  if (!opened.ok) throw new Error(opened.error.message)
  const gate = async (task: Task = w.task): Promise<GateFile> => {
    const found = await readGate(w.ctx, task)
    if (found === null) throw new Error("No gate")
    return found
  }
  return { ...w, gate }
}

describe("a decision on the Plan", () => {
  test("is not saved when the Plan changed after it was checked", async () => {
    const w = await waiting()
    const path = readmePath(w.task)
    // The time of the decision is taken between the two readings of the Plan.
    const now = () => {
      w.fs.files.set(path, `${w.fs.files.get(path)}\nOne more line.\n`)
      return w.clock.now()
    }
    const editing: Ctx = { ...w.ctx, clock: { ...w.ctx.clock, now } }
    const refused = await saveDecision(editing, w.task, "approved", { by: "cockpit" })
    expect(refused).toMatchObject({ ok: false, error: { code: "review_pending" } })
    expect((await w.gate()).decision).toBe("pending")
  })

  test("is not applied to the review that replaced the one it was made on", async () => {
    const w = await waiting()
    const saved = await saveDecision(w.ctx, w.task, "changes", { by: "cockpit", remark: "Shorter" })
    expect(saved.ok).toBe(true)
    const now = await w.gate()
    const refused = await settle(w.ctx, w.task, { ...now, id: "earlier-review" })
    expect(!refused.ok && refused.error.message).toContain("replaced by a newer one")
    expect((await w.gate()).settled).toBeUndefined()
    expect((await settle(w.ctx, w.task, now)).ok).toBe(true)
  })

  test("to change it is taken up again after a write that failed in the middle", async () => {
    const w = await waiting()
    await saveDecision(w.ctx, w.task, "changes", { by: "cockpit", remark: "Shorter" })
    let failed = false
    const fail =
      (write: Ctx["fs"]["writeFile"]): Ctx["fs"]["writeFile"] =>
      async (path, ...rest) => {
        if (path === readmePath(w.task) && !failed) {
          failed = true
          throw new Error("disk full")
        }
        return write(path, ...rest)
      }
    const { fs } = w.ctx
    const full: Ctx = {
      ...w.ctx,
      fs: { ...fs, writeFile: fail(fs.writeFile), atomicWrite: fail(fs.atomicWrite) },
    }
    await expect(settle(full, w.task, await w.gate())).rejects.toThrow("disk full")
    expect((await w.gate()).settled).toBeUndefined()
    expect((await settle(w.ctx, w.task, await w.gate())).ok).toBe(true)
    expect((await w.gate()).settled).toBe(true)
  })
})

test("changes asked for at the Plan reach a run that moved on in the same moment", async () => {
  const w = await waiting()
  await saveDecision(w.ctx, w.task, "changes", { by: "cockpit", remark: "Shorter" })
  const pinned = async () => {
    const pin = await readFactoryPin(w.ctx, w.task.runtimeDir)
    if (pin === null) throw new Error("No run")
    return pin
  }
  let moved = false
  const { fs } = w.ctx
  const withLock: Ctx["fs"]["withLock"] = async (path, action, options) => {
    if (path.endsWith("factory-transition.lock") && !moved) {
      moved = true
      const pin = await pinned()
      const run = { ...pin.run, revision: pin.run.revision + 1 }
      await writeFactoryPin(w.ctx, w.task.runtimeDir, { ...pin, run })
    }
    return fs.withLock(path, action, options)
  }
  const busy: Ctx = { ...w.ctx, fs: { ...fs, withLock } }
  expect((await settle(busy, w.task, await w.gate())).ok).toBe(true)
  expect(moved).toBe(true)
  const gates = (await pinned()).run.attempts.flatMap((attempt) => attempt.gates)
  expect(gates.map((gate) => gate.state)).toContain("changes-requested")
})

describe("in the agent's own chat", () => {
  const env = { HOME: "/home/test", CLAUDE_CODE_SESSION_ID: SESSION }

  /** The person types `approve` in this session, which works on `task`. */
  async function say(w: Awaited<ReturnType<typeof waiting>>, task: Task) {
    w.clock.set(w.clock.now() + 1000)
    await bindSession(w.ctx, task)
    await w.fs.writeFile(
      `/home/test/.claude/projects/-repo/${SESSION}.jsonl`,
      JSON.stringify({
        ...{ type: "user", sessionId: SESSION, timestamp: w.clock.now() },
        message: { role: "user", content: "approve" },
      }),
    )
    await recordPrompt(w.ctx, { session: SESSION, prompt: "approve" })
    return recordChatApproval(w.ctx, { session: SESSION, prompt: "approve" })
  }

  test("a typed approval with two open reviews of this session approves neither", async () => {
    const w = await waiting(env)
    const other = await createTask(w.ctx, w.repo, "Another change", { answers: "app" })
    await writeGate(w.ctx, other, { ...(await w.gate()), id: "other-review" })
    for (const task of [w.task, other]) {
      expect(await say(w, task)).toBeNull()
      for (const each of [w.task, other]) expect((await w.gate(each)).decision).toBe("pending")
    }
    // One of them decided, the same word is for the one that is left.
    await writeGate(w.ctx, other, { ...(await w.gate(other)), settled: true })
    expect(await say(w, w.task)).toContain("QualityLayer recorded")
    expect((await w.gate()).decision).toBe("approved")
  })

  test("a typed approval in a session that went on to another task approves nothing here", async () => {
    const w = await waiting(env)
    await patchReadme(w.ctx, w.task, { approvals: "terminal" })
    const other = await createTask(w.ctx, w.repo, "Another change", { answers: "terminal" })
    expect(await say(w, other)).toBeNull()
    expect((await w.gate()).decision).toBe("pending")
    expect(await say(w, w.task)).toContain("QualityLayer recorded")
  })

  test("a pick made for a review that was replaced since is not taken for the new one", async () => {
    const w = await waiting(env)
    const task: Task = { ...w.task, approvals: "terminal" }
    const question = "Approve the Plan?"
    const input = {
      ...{ session: SESSION, question, answer: "Approve" },
      proof: { agent: "claude-code", answers: [] },
    } as unknown as Parameters<typeof matchDirectChatReview>[2]
    const match = await matchDirectChatReview(w.ctx, task, input)
    if (match === null) throw new Error("The pick fits no question")
    expect(await verifyDirectPickTarget(w.ctx, match, input)).toMatchObject({ question })
    await writeGate(w.ctx, task, { ...(await w.gate()), id: "newer-review" })
    expect(await verifyDirectPickTarget(w.ctx, match, input)).toBeNull()
  })
})
