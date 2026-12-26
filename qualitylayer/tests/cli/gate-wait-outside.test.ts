// A session outside the App (the person's own terminal agent) has nothing that wakes its ended
// turn: `gate wait` returns when the reviewers finish or the person decides, the Plan's approval
// honours Settings' handover there too, and `next` names `gate wait` instead of a wake that never
// comes. An App-run session keeps the plain moves.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { waitGateCmd } from "../../src/cli/commands/gate-wait.ts"
import { writeConfig } from "../../src/core/config.ts"
import { foreignLeadRefusal } from "../../src/core/handoff/outside-actions.ts"
import { implementPrompt } from "../../src/core/handoff/prompt.ts"
import { compass } from "../../src/core/next/compass.ts"
import { buildRoute } from "../../src/core/next/implement.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { createTask, patchReadme, readEvents } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

async function world(env: Record<string, string> = {}) {
  const mem = memCtx({ env: { QUALITYLAYER_SESSION: "planner", ...env } })
  const repo = await resolveRepo(mem.ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const task = await createTask(mem.ctx, repo.data, "Add a --version flag", { type: "feature" })
  await patchReadme(mem.ctx, task, { base: "base", answers: "app" })
  return { ...mem, task: { ...task, answers: "app" as const } }
}

type World = Awaited<ReturnType<typeof world>>

const gate = (w: World, fields: Record<string, unknown>) =>
  w.ctx.fs.atomicWrite(
    join(w.task.runtimeDir, "gate.json"),
    JSON.stringify({
      id: "g1",
      target: "01-plan.md",
      opened: 1,
      decision: "pending",
      session: "planner",
      ...fields,
    }),
  )

const review = (w: World, state: string) =>
  w.ctx.fs.atomicWrite(
    join(w.task.runtimeDir, "review-plan.json"),
    JSON.stringify({ point: "plan", by: "codex", name: "Codex", model: "gpt", state, started: 1 }),
  )

const data = (result: { ok: boolean }) =>
  (result as { ok: true; data: Record<string, unknown> }).data

describe("gate wait outside the App", () => {
  test("the Plan's approval under the fresh handover hands the build to a fresh session", async () => {
    const w = await world()
    await writeConfig(w.ctx, { planHandover: "fresh" })
    await patchReadme(w.ctx, w.task, { stage: "implement" })
    await gate(w, { decision: "approved", settled: true, by: "cockpit" })
    const reply = data(await waitGateCmd(w.ctx, w.task, []))
    expect(reply.decision).toBe("approved")
    expect(reply.stop).toBe("implement")
    expect(String(reply.then_do)).toContain("prefer a fresh build session")
    expect(String(reply.message).split("\n")[1]).toStartWith("Another session or agent")
    expect((await readEvents(w.ctx, w.task)).map((e) => e.event)).toContain("implement_stop_shown")
  })

  test("under the default handover the approval says to build here", async () => {
    const w = await world()
    await patchReadme(w.ctx, w.task, { stage: "implement" })
    await gate(w, { decision: "approved", settled: true, by: "cockpit" })
    const reply = data(await waitGateCmd(w.ctx, w.task, []))
    expect(String(reply.then_do)).toContain("Start implementation immediately")
    expect(String(reply.message).split("\n")[1]).toStartWith("Build here now")
  })

  test("the approval's own pick in the App outranks Settings, and the stop is recorded once", async () => {
    const w = await world()
    await writeConfig(w.ctx, { planHandover: "fresh" })
    await patchReadme(w.ctx, w.task, { stage: "implement" })
    // Approve ▾ › Continue in this session, kept on the gate by the App.
    await gate(w, { decision: "approved", settled: true, by: "cockpit", handover: "continue" })
    const reply = data(await waitGateCmd(w.ctx, w.task, []))
    expect(String(reply.then_do)).toContain("Start implementation immediately")
    await waitGateCmd(w.ctx, w.task, [])
    const shown = (await readEvents(w.ctx, w.task)).filter(
      (e) => e.event === "implement_stop_shown",
    )
    expect(shown).toHaveLength(1)
    expect(shown[0]?.gate).toBe("g1")
    // A fresh session picked with this approval, whatever Settings say.
    await writeConfig(w.ctx, { planHandover: "continue" })
    await gate(w, { decision: "approved", settled: true, by: "cockpit", handover: "fresh" })
    expect(String(data(await waitGateCmd(w.ctx, w.task, [])).then_do)).toContain(
      "This approval asks for a fresh build session",
    )
  })

  test("Choose where to build leaves the build to the person in the App", async () => {
    const w = await world()
    // The App records the approval and keeps the gate unsettled: the person starts the build there.
    await gate(w, { decision: "approved", by: "cockpit", handover: "manual" })
    const reply = data(await waitGateCmd(w.ctx, w.task, []))
    expect(reply.decision).toBe("approved")
    expect(String(reply.then_do)).toContain("the person chooses there where the build runs")
    expect(String(reply.then_do)).not.toContain("Run `qualitylayer build start")
  })

  test("a running Plan review keeps the wait; a finished one returns its findings", async () => {
    const w = await world()
    await gate(w, { waitsFor: "plan" })
    await review(w, "running")
    const waiting = data(await waitGateCmd(w.ctx, w.task, ["--wait-seconds", "1"]))
    expect(waiting.waiting).toBe(true)
    expect(String(waiting.then_do)).toContain("the review")
    await review(w, "done")
    const ready = data(await waitGateCmd(w.ctx, w.task, []))
    expect(ready.decision).toBe("review-ready")
    expect(String(ready.then_do)).toContain("open the Plan gate again")
  })

  test("before the gate opens, the drafted Plan's review is waited for the same way", async () => {
    const w = await world()
    await review(w, "running")
    const waiting = data(await waitGateCmd(w.ctx, w.task, ["--wait-seconds", "1"]))
    expect(waiting.waiting).toBe(true)
    await review(w, "done")
    expect(data(await waitGateCmd(w.ctx, w.task, [])).decision).toBe("review-ready")
  })
})

describe("next names the wait that works where the session runs", () => {
  test("outside the App the open Plan gate and the running review wait with gate wait", async () => {
    const w = await world()
    await gate(w, {})
    const open = data(await compass(w.ctx))
    expect((open.moves as { command: string }[])[0]?.command).toBe("qualitylayer gate wait")
    expect(String(open.message)).toContain("qualitylayer gate wait")
    await gate(w, { waitsFor: "plan" })
    await review(w, "running")
    const reviewing = data(await compass(w.ctx))
    expect((reviewing.moves as { command: string }[])[0]?.command).toBe("qualitylayer gate wait")
  })

  test("an App-run session keeps the plain move: the App wakes it", async () => {
    const w = await world({ QUALITYLAYER_RUN: "run-1" })
    await gate(w, {})
    const open = data(await compass(w.ctx))
    expect((open.moves as { command: string }[])[0]?.command).toBe("qualitylayer next")
  })

  test("approvals in the agent's chat keep the plain move", async () => {
    const w = await world()
    await patchReadme(w.ctx, w.task, { answers: "terminal" })
    await gate(w, {})
    const open = data(await compass(w.ctx))
    expect((open.moves as { command: string }[])[0]?.command).toBe("qualitylayer next")
  })

  test("the approved Plan's planner hears the fresh handover; another session does not", async () => {
    const w = await world()
    await writeConfig(w.ctx, { planHandover: "fresh" })
    await patchReadme(w.ctx, w.task, { stage: "implement" })
    await gate(w, { decision: "approved", settled: true })
    expect(String(data(await compass(w.ctx)).message)).toContain("prefer a fresh build session")
    const other = await world({ QUALITYLAYER_SESSION: "fresh-builder" })
    await writeConfig(other.ctx, { planHandover: "fresh" })
    await patchReadme(other.ctx, other.task, { stage: "implement" })
    await gate(other, { decision: "approved", settled: true })
    expect(String(data(await compass(other.ctx)).message)).toBe(
      "Implement: the Plan is approved and no session builds it yet.",
    )
  })

  test("an App-run planner is not told to share the prompt: the App launches the fresh session", async () => {
    const w = await world({ QUALITYLAYER_RUN: "run-1" })
    await writeConfig(w.ctx, { planHandover: "fresh" })
    await patchReadme(w.ctx, w.task, { stage: "implement" })
    await gate(w, { decision: "approved", settled: true })
    expect(String(data(await compass(w.ctx)).message)).not.toContain("prefer a fresh build session")
  })
})

describe("words that follow the handover setting", () => {
  test("the fresh handover lists another session first and recommends it", () => {
    const fresh = implementPrompt(
      { slug: "t" },
      "claude-code",
      "",
      { slices: 1, tasks: 1 },
      "fresh",
    )
    expect(fresh.message.split("\n")[1]).toStartWith("Another session or agent")
    expect(buildRoute("fresh").recommended).toBe(1)
    expect(buildRoute().recommended).toBe(0)
  })

  test("a session that does not lead the build is told its moves", () => {
    const refusal = foreignLeadRefusal("This task's build runs in another terminal.", "t")
    expect(refusal.ok).toBe(false)
    if (!refusal.ok) {
      expect(refusal.error.code).toBe("not_owner")
      expect(
        (refusal.error as { missing?: { move: string }[] }).missing?.map((m) => m.move),
      ).toEqual(["qualitylayer next", "qualitylayer task takeover --task t"])
    }
  })
})

describe("gate wait hears no decision twice", () => {
  test("in Verify the Plan's old approval does not answer: the second opinion is waited for", async () => {
    const w = await world()
    await patchReadme(w.ctx, w.task, { stage: "verify" })
    const task = { ...w.task, stage: "verify" as const }
    await gate(w, { decision: "approved", settled: true, by: "cockpit", decided: 1 })
    const run = (state: string) =>
      w.ctx.fs.atomicWrite(
        join(task.runtimeDir, "review-verify.json"),
        JSON.stringify({
          point: "verify",
          by: "codex",
          name: "Codex",
          model: "gpt",
          state,
          started: 5,
        }),
      )
    await run("running")
    const waiting = data(await waitGateCmd(w.ctx, task, ["--wait-seconds", "1"]))
    expect(waiting.waiting).toBe(true)
    expect(String(waiting.then_do)).toContain("Still waiting for the review")
    await run("done")
    const ready = data(await waitGateCmd(w.ctx, task, ["--wait-seconds", "1"]))
    expect(ready.decision).toBe("review-ready")
  })

  test("changes asked before the redrafted Plan's review: the review is waited for", async () => {
    const w = await world()
    await gate(w, { decision: "changes", decided: 0 })
    await review(w, "running")
    const waiting = data(await waitGateCmd(w.ctx, w.task, ["--wait-seconds", "1"]))
    expect(waiting.waiting).toBe(true)
  })
})
