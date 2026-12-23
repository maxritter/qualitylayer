// A task planned in the App and built outside it: QualityLayer tells such a build from one the App
// runs, finishes the App's planner when the outside build picks the task up (marks it, tells it in its
// window when its turn has ended), closes it at the end of its next turn, and words its stop for it.

import { expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  answeredHereMessage,
  finishPlannerForOutsideBuild,
  outsideBuild,
  plannerFinishMessage,
  plannerStopWords,
  wakeOutsideSession,
} from "../../src/core/handoff/outside.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { handedOffBoundary, watchIdleRun } from "../../src/core/run/idle.ts"
import { createRun, readRun, updateRun, writeHost } from "../../src/core/run/registry.ts"
import { keyOf } from "../../src/core/task/binding.ts"
import { realCtx } from "../../src/ctx.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

const identity = { pid: 1, processStart: "fixture", pidDomain: "posix", knownBy: "lead" } as const
const BUILDER = "codex-build-thread"
const PLANNER = "claude-planner-session"

/** A planner run whose last turn ended (an accepted Stop at sequence 2). */
function idlePlanner(run: RunRecord, task: { runtimeDir: string; id: string }): RunRecord {
  return {
    ...run,
    status: "running",
    task: task.id,
    taskRuntimeDir: task.runtimeDir,
    nativeSession: PLANNER,
    eventSequence: 2,
    lastPrompt: { generation: run.generation, sequence: 1 },
    runEvents: [
      {
        generation: run.generation,
        sequence: 2,
        at: new Date().toISOString(),
        nativeSession: PLANNER,
        event: "Stop",
        caller: identity,
        lead: true,
        accepted: true,
      },
    ],
  }
}

async function fixture(stage: "implement" | "verify" = "implement") {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const ctx = realCtx({ env: repo.env, cwd: repo.repo })
  const runtimeDir = join(home, "projects", "repo-fixture", "tasks", "2026-10-22-hello")
  mkdirSync(runtimeDir, { recursive: true })
  const task = {
    runtimeDir,
    slug: "2026-10-22-hello",
    repoId: "repo-fixture",
    stage: stage as "implement" | "verify" | "plan",
    repoRoot: repo.repo,
    id: "repo-fixture~2026-10-22-hello",
  }
  const created = createRun(home, {
    agent: "claude-code",
    cwd: repo.repo,
    purpose: { kind: "new-task", request: "Say hello in Python" },
    idempotencyKey: "planner-fixture",
  })
  const planner = updateRun(home, created.id, created.generation, idlePlanner(created, task))
  return { repo, home, ctx, task, planner }
}

/** The outside build session took the build, as `build start` records it, and left its live files. */
function outsideClaim(task: { runtimeDir: string }, hookRun?: { id: string; generation: number }) {
  const key = keyOf(BUILDER)
  writeFileSync(
    join(task.runtimeDir, "build-lead.json"),
    JSON.stringify({ session: key, since: 1000, heartbeat: 1000 }),
  )
  const live = join(task.runtimeDir, "live", key)
  mkdirSync(live, { recursive: true })
  writeFileSync(
    join(live, "process.json"),
    JSON.stringify({ pid: 4242, agent: "codex", transcript: null, at: 1000, sessionId: BUILDER }),
  )
  writeFileSync(
    join(live, "hook.json"),
    JSON.stringify({ at: 1000, event: "PreToolUse", agent: "codex", words: "", run: hookRun }),
  )
  writeFileSync(
    join(task.runtimeDir, "session.json"),
    JSON.stringify({
      agent: "codex",
      phase: "implement",
      state: "busy",
      heartbeat: 1,
      since: 1,
      checkout: "/work/hello",
    }),
  )
  return key
}

test("a build taken by a session the App does not run is outside; the App's own build is not", async () => {
  const f = await fixture()
  try {
    expect(await outsideBuild(f.ctx, f.task)).toBeNull()
    const key = outsideClaim(f.task)
    expect(await outsideBuild(f.ctx, f.task)).toEqual({
      agent: "codex",
      session: key,
      sessionId: BUILDER,
      since: 1000,
      folder: "/work/hello",
    })
    // Before the build there is no build to be outside.
    expect(await outsideBuild(f.ctx, { ...f.task, stage: "plan" })).toBeNull()
    // A hook that names an App run is the App's own session.
    outsideClaim(f.task, { id: f.planner.id, generation: 1 })
    expect(await outsideBuild(f.ctx, f.task)).toBeNull()
    outsideClaim(f.task)
    // An App build session for the task is up: the build came back.
    const build = createRun(f.home, {
      agent: "codex",
      cwd: f.repo.repo,
      purpose: { kind: "task", task: f.task.slug },
      idempotencyKey: "app-build",
    })
    updateRun(f.home, build.id, build.generation, {
      status: "running",
      taskRuntimeDir: f.task.runtimeDir,
    })
    expect(await outsideBuild(f.ctx, f.task)).toBeNull()
    updateRun(f.home, build.id, build.generation, { status: "stopped" })
    expect(await outsideBuild(f.ctx, f.task)).not.toBeNull()
    // An App run holding the session itself is the App's.
    updateRun(f.home, build.id, build.generation, { nativeSession: BUILDER })
    expect(await outsideBuild(f.ctx, f.task)).toBeNull()
  } finally {
    await f.repo.cleanup()
  }
})

test("the outside claim tells an idle App planner once and marks it handed off", async () => {
  const f = await fixture()
  try {
    outsideClaim(f.task)
    const sent: { run: string; text: string }[] = []
    const send = async (run: RunRecord, text: string) => {
      sent.push({ run: run.id, text })
    }
    expect(await finishPlannerForOutsideBuild(f.ctx, f.task, send)).toEqual([
      { run: f.planner.id, told: true },
    ])
    expect(sent).toEqual([{ run: f.planner.id, text: plannerFinishMessage("codex") }])
    expect(sent[0]?.text).toContain("Codex took over the build of this task outside the App")
    const marked = readRun(f.home, f.planner.id)
    expect(marked?.handedOff).toMatchObject({
      agent: "codex",
      session: keyOf(BUILDER),
      sequence: 2,
      told: true,
    })
    // A second claim call changes nothing and says nothing again.
    expect(await finishPlannerForOutsideBuild(f.ctx, f.task, send)).toEqual([])
    expect(sent).toHaveLength(1)
  } finally {
    await f.repo.cleanup()
  }
})

test("a planner in a turn, or one somebody types into, is marked but not spoken over", async () => {
  const f = await fixture()
  try {
    outsideClaim(f.task)
    // Somebody typed into the planner's window a moment ago.
    writeHost(f.home, f.planner.id, {
      protocol: 1,
      run: f.planner.id,
      generation: f.planner.generation,
      lastInputAt: Date.now(),
    } as never)
    const sent: string[] = []
    const result = await finishPlannerForOutsideBuild(f.ctx, f.task, async (_run, text) => {
      sent.push(text)
    })
    expect(result).toEqual([{ run: f.planner.id, told: false }])
    expect(sent).toEqual([])
    expect(readRun(f.home, f.planner.id)?.handedOff?.told).toBe(false)
  } finally {
    await f.repo.cleanup()
  }
})

test("nothing is marked while the App runs the build", async () => {
  const f = await fixture()
  try {
    outsideClaim(f.task, { id: f.planner.id, generation: 1 })
    expect(await finishPlannerForOutsideBuild(f.ctx, f.task, async () => {})).toEqual([])
    expect(readRun(f.home, f.planner.id)?.handedOff).toBeUndefined()
  } finally {
    await f.repo.cleanup()
  }
})

test("the host closes a handed-off planner at the first turn that ends after the mark, even watched", async () => {
  const f = await fixture()
  try {
    const run = readRun(f.home, f.planner.id) as RunRecord
    expect(handedOffBoundary(run, 2)).toBe(false)
    expect(
      handedOffBoundary(
        { ...run, handedOff: { agent: "codex", session: "k", at: "", sequence: 2, told: true } },
        2,
      ),
    ).toBe(false)
    expect(
      handedOffBoundary(
        { ...run, handedOff: { agent: "codex", session: "k", at: "", sequence: 2, told: true } },
        4,
      ),
    ).toBe(true)
    const stops: number[] = []
    const monitor = watchIdleRun({
      home: f.home,
      id: run.id,
      generation: run.generation,
      // A person watches the planner and the idle rules would hold it: the handoff still closes it.
      attached: () => true,
      blocked: async () => true,
      timeoutMs: 60 * 60_000,
      stop: (sequence) => stops.push(sequence),
    })
    try {
      updateRun(f.home, run.id, run.generation, {
        handedOff: {
          agent: "codex",
          session: "k",
          at: new Date().toISOString(),
          sequence: 2,
          told: true,
        },
      })
      await Bun.sleep(150)
      // The turn that was over before the mark does not close it.
      expect(stops).toEqual([])
      // The planner answers the message and its turn ends.
      updateRun(f.home, run.id, run.generation, (current) => ({
        eventSequence: 4,
        lastPrompt: { generation: current.generation, sequence: 3 },
        runEvents: [
          ...(current.runEvents ?? []),
          {
            ...(current.runEvents?.[0] as NonNullable<RunRecord["runEvents"]>[number]),
            sequence: 3,
            event: "UserPromptSubmit",
            accepted: undefined,
          },
          {
            ...(current.runEvents?.[0] as NonNullable<RunRecord["runEvents"]>[number]),
            sequence: 4,
            at: new Date().toISOString(),
          },
        ],
      }))
      const deadline = Date.now() + 20_000
      while (stops.length === 0 && Date.now() < deadline) await Bun.sleep(20)
      expect(stops).toEqual([4])
    } finally {
      monitor.dispose()
    }
  } finally {
    await f.repo.cleanup()
  }
})

test("the planner is told who builds the task and where, never to open the Agent panel for an outside build", async () => {
  const f = await fixture()
  try {
    const app = await plannerStopWords(f.ctx, f.task)
    expect(app.message).toBe(
      "Planning is complete. Open this task's Agent panel in the App to continue.",
    )
    writeFileSync(
      join(f.task.runtimeDir, "start.json"),
      JSON.stringify({
        agent: "other",
        orchestrator: null,
        workers: null,
        effort: null,
        goal: false,
        where: "new",
        answers: "terminal",
        at: 1,
      }),
    )
    const chosen = await plannerStopWords(f.ctx, f.task)
    expect(chosen.message).toBe("Planning is complete. The build runs outside the App.")
    outsideClaim(f.task)
    const taken = await plannerStopWords(f.ctx, f.task)
    expect(taken.message).toBe("Planning is complete. Codex builds this task outside the App.")
    expect(taken.built_outside).toEqual({ agent: "codex" })
    for (const words of [app, chosen, taken]) {
      expect(words.instructions).toContain("End this planning turn with one closing line")
    }
    expect(taken.message).not.toContain("Agent panel")
  } finally {
    await f.repo.cleanup()
  }
})

test("an answer given here wakes the Codex session waiting outside the App, and no session the App runs", async () => {
  const f = await fixture()
  try {
    const key = outsideClaim(f.task)
    writeFileSync(join(f.task.runtimeDir, "live", "owner.json"), JSON.stringify({ key, at: 1 }))
    const woken: [string, string, string][] = []
    const wake = (thread: string, text: string, cwd: string) => {
      woken.push([thread, text, cwd])
      return "queued" as const
    }
    const text = answeredHereMessage(2, "Keep them on seats")
    expect(await wakeOutsideSession(f.ctx, f.task, text, wake)).toBe("queued")
    expect(woken).toEqual([[BUILDER, text, "/work/hello"]])
    expect(text).toContain("answered question 2 in the App: “Keep them on seats”")
    // The App's own session hears its answers through its wait.
    outsideClaim(f.task, { id: f.planner.id, generation: 1 })
    expect(await wakeOutsideSession(f.ctx, f.task, text, wake)).toBe("not-woken")
    // Another agent picks the answer up at its next call.
    outsideClaim(f.task)
    writeFileSync(
      join(f.task.runtimeDir, "live", key, "process.json"),
      JSON.stringify({ pid: 1, agent: "claude-code", transcript: null, at: 1, sessionId: "abc" }),
    )
    expect(await wakeOutsideSession(f.ctx, f.task, text, wake)).toBe("not-woken")
    expect(woken).toHaveLength(1)
  } finally {
    await f.repo.cleanup()
  }
})

test("a task start may resume the outside session's own native conversation, and nothing else may", async () => {
  const { parseRunStart } = await import("../../src/server/runs.ts")
  const start = {
    agent: "codex",
    purpose: { kind: "task", task: "repo~2026-10-22-hello" },
    idempotencyKey: "resume-1",
    resumeNative: "019a1636-codex-thread",
  }
  expect(parseRunStart(start).resumeNative).toBe("019a1636-codex-thread")
  for (const bad of [
    { ...start, resumeNative: "../etc/passwd" },
    { ...start, purpose: { kind: "new-task", request: "x" } },
    { ...start, agent: "other" },
  ])
    expect(() => parseRunStart(bad)).toThrow()
})
