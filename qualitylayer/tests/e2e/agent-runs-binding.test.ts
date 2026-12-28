import { expect, spyOn, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { compactionStarts } from "../../src/cli/commands/hook-session.ts"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { taskCmd } from "../../src/cli/commands/task.ts"
import { open, readGate, record, settle } from "../../src/core/gate/gate.ts"
import { forTask } from "../../src/core/handoff/pick-build.ts"
import { readLive } from "../../src/core/live/read.ts"
import { recordHook } from "../../src/core/live/record.ts"
import { readBuildLead } from "../../src/core/next/build-lead.ts"
import { brief, buildStartVerb } from "../../src/core/next.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { reviewerEnv } from "../../src/core/review/cross.ts"
import {
  AttentionSignals,
  acceptedStopEvent,
  acceptedStopSequence,
  acceptedTurnBoundary,
  invalidateRunBoundary,
  recordRunHook,
  reserveRunRestart,
  runAttention,
  runBriefsDirectory,
  settleRunStop,
  withManagedRunNext,
} from "../../src/core/run/bind.ts"
import { acquireRunLeases, releaseRunLeases } from "../../src/core/run/lease.ts"
import {
  connectHost,
  createRun,
  identityState,
  nextGeneration,
  processIdentity,
  readHost,
  readRun,
  runDir,
  startHost,
  updateRun,
  writeHost,
  writeLaunch,
} from "../../src/core/run/registry.ts"
import { pidAlive } from "../../src/core/self.ts"
import { boundSlug, keyOf } from "../../src/core/task/binding.ts"
import { openQuestion } from "../../src/core/task/question.ts"
import { createTask, loadTask, readEvents, touchSession } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { run as runCli } from "../../src/main.ts"
import { resumeStage } from "../../src/server/runs-resume.ts"
import { admitted } from "../helpers/admission.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"
import { keepRequest, replaceBody, TASK_PLAN, TASK_PLAN_AGENTS } from "../helpers/taskDocs.ts"
import { BINARY, tmpRepo } from "../helpers/tmpRepo.ts"
import { budget } from "../helpers/windowsBudget.ts"
import { endOwnedLead, ownedLead, preciseStart } from "../helpers/windowsLead.ts"

async function fixtureLine(
  output: ReadableStreamDefaultReader<Uint8Array>,
  buffered: { text: string },
): Promise<string> {
  while (!buffered.text.includes("\n")) {
    const chunk = await output.read()
    if (chunk.done) throw new Error("Owned zombie fixture stdout EOF before a complete line")
    buffered.text += new TextDecoder().decode(chunk.value)
    if (buffered.text.length > 1024)
      throw new Error("Owned zombie fixture stdout exceeds 1024 bytes")
  }
  const end = buffered.text.indexOf("\n")
  const line = buffered.text.slice(0, end)
  buffered.text = buffered.text.slice(end + 1)
  return line
}

function requiredRun(home: string, id: string) {
  const run = readRun(home, id)
  if (!run) throw new Error("fixture run missing")
  return run
}

/** `task start "<request>" [--title …]`, as the lead runs it: its reply names the created task. */
async function startTask(ctx: ReturnType<typeof realCtx>, words: string[]) {
  const started = await taskCmd(ctx, ["start", ...words])
  return started.ok ? { ok: true as const, data: started.data as Record<string, unknown> } : started
}

async function fixture(agent: "claude-code" | "codex" = "codex") {
  const repo = await tmpRepo()
  // The person already chose where they answer, so a task starts without the place question.
  await Bun.write(
    join(repo.home, ".qualitylayer", "config.json"),
    JSON.stringify({ answers: "app", answerPlaceChosen: true }),
  )
  const run = createRun(repo.env.QUALITYLAYER_HOME as string, {
    agent,
    cwd: repo.repo,
    idempotencyKey: "new-task",
    purpose: { kind: "new-task", request: "start feature" },
    nativeSession: "lead-session",
  })
  updateRun(repo.env.QUALITYLAYER_HOME as string, run.id, 1, {
    ...ownedLead(repo.env.QUALITYLAYER_HOME as string, run),
    status: "running",
  })
  const ctx = realCtx({
    env: { ...repo.env, QUALITYLAYER_RUN: run.id, CODEX_THREAD_ID: "lead-session" },
    cwd: repo.repo,
  })
  return { repo, run, ctx }
}

async function planningFixture() {
  const original = await fixture()
  const created = await startTask(original.ctx, ["continue this existing plan"])
  if (!created.ok) throw new Error(created.error.message)
  const taskId = requiredRun(original.ctx.home, original.run.id).task
  if (!taskId) throw new Error("The original planning task was not bound")
  endOwnedLead(original.ctx.home, original.run.id)
  updateRun(original.ctx.home, original.run.id, 1, { status: "stopped", lead: undefined })
  await releaseRunLeases(original.ctx, original.run.id, 1)
  const run = createRun(original.ctx.home, {
    agent: "codex",
    cwd: original.repo.repo,
    idempotencyKey: "existing-planning",
    purpose: { kind: "task", task: taskId, phase: "planning" },
    nativeSession: "planning-session",
  })
  updateRun(original.ctx.home, run.id, 1, {
    ...ownedLead(original.ctx.home, run),
    status: "running",
  })
  const ctx = realCtx({
    cwd: original.repo.repo,
    env: { ...original.repo.env, QUALITYLAYER_RUN: run.id, CODEX_THREAD_ID: "planning-session" },
  })
  const ref = await resolveRepo(ctx)
  const task = ref.ok ? await loadTask(ctx, ref.data, String(created.data.task)) : null
  if (!task) throw new Error("Existing planning task missing")
  return { ...original, ctx, run, task }
}

test("an existing task's managed planning role actually continues the Plan with explicit task selection", async () => {
  const { repo, ctx, task } = await planningFixture()
  try {
    const plan = join(task.dir, "01-plan.md")
    await ctx.fs.writeFile(plan, replaceBody(await ctx.fs.readFile(plan), TASK_PLAN))
    const agents = join(task.dir, "agents/01-plan.md")
    await ctx.fs.writeFile(agents, keepRequest(await ctx.fs.readFile(agents), TASK_PLAN_AGENTS))
    for (const args of [[], ["--task", task.slug]]) {
      const phases: (typeof ctx.managedRunPhase)[] = []
      const reply = await withManagedRunNext(ctx, args, async (inside) => {
        expect(inside.managedRunPurpose).toBe("task")
        phases.push(inside.managedRunPhase)
        expect(inside.managedBuildEntry).toBe(false)
        return brief(inside, "plan")
      })
      expect(reply, JSON.stringify(reply)).toMatchObject({
        ok: true,
        data: { phase: "plan", task: task.slug },
      })
      expect(phases).toEqual(["planning"])
    }
    expect(await readBuildLead(ctx, task)).toBeNull()
    expect((await open(ctx, task, "01-plan.md")).ok).toBe(true)
    expect((await record(ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
    const gate = await readGate(ctx, task)
    if (!gate) throw new Error("Missing recorded gate")
    expect((await settle(ctx, task, gate)).ok).toBe(true)
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    expect((await loadTask(ctx, ref.data, task.slug))?.stage).toBe("implement")
    expect(await readBuildLead(ctx, task)).toBeNull()
    expect((await readEvents(ctx, task)).some((event) => event.event === "implement_started")).toBe(
      false,
    )
  } finally {
    repo.cleanup()
  }
})

test("a planning-role wrapper rejects implement and foreign identity before its action", async () => {
  const { repo, run, ctx, task } = await planningFixture()
  try {
    let calls = 0
    const action = async () => {
      calls++
      return { ok: true as const, data: {} }
    }
    const refused = await withManagedRunNext(ctx, ["--implement"], action)
    expect(refused.ok).toBe(false)
    if (!refused.ok) expect(refused.error.message).toContain("for planning")
    const wrong = {
      ...ctx,
      env: {
        cwd: ctx.env.cwd,
        get: (name: string) => (name === "CODEX_THREAD_ID" ? "helper" : ctx.env.get(name)),
      },
    }
    expect((await withManagedRunNext(wrong, [], action)).ok).toBe(false)
    expect((await withManagedRunNext(ctx, ["--task", "another-task"], action)).ok).toBe(false)
    expect(calls).toBe(0)
    expect(await readBuildLead(ctx, task)).toBeNull()
    const stale = {
      ...ctx,
      fs: {
        ...ctx.fs,
        withLock: async <T>(path: string, locked: () => Promise<T>) => {
          if (path.endsWith(".bind.lock"))
            writeFileSync(
              join(runDir(ctx.home, run.id), "run.json"),
              JSON.stringify({ ...requiredRun(ctx.home, run.id), generation: 2 }),
            )
          return ctx.fs.withLock(path, locked)
        },
      },
    }
    expect((await withManagedRunNext(stale, [], action)).ok).toBe(false)
    expect(calls).toBe(0)
  } finally {
    repo.cleanup()
  }
})

test("only a validated native planner receives its run's generated inputs, across task binding", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    const expected = join(runDir(ctx.home, run.id), "briefs")
    const wrong = realCtx({
      env: { ...repo.env, QUALITYLAYER_RUN: run.id, CODEX_THREAD_ID: "helper-session" },
      cwd: repo.repo,
    })
    let calls = 0
    const action = async (inside: typeof ctx) => {
      calls++
      expect(inside.managedRunPurpose).toBe("new-task")
      expect(inside.managedRunPhase).toBeUndefined()
      expect(inside.managedBriefsDir).toBe(expected)
      return { ok: true as const, data: {} }
    }
    expect((await withManagedRunNext(wrong, [], action)).ok).toBe(false)
    expect(existsSync(expected)).toBe(false)
    expect(calls).toBe(0)
    expect((await withManagedRunNext({ ...ctx, managedRunPhase: "planning" }, [], action)).ok).toBe(
      true,
    )
    expect(calls).toBe(1)
    expect(existsSync(expected)).toBe(true)
    const other = createRun(ctx.home, {
      agent: "codex",
      cwd: repo.repo,
      idempotencyKey: "other",
      purpose: { kind: "new-task", request: "unrelated" },
      nativeSession: "other-native",
    })
    const otherCtx = realCtx({
      env: { ...repo.env, QUALITYLAYER_RUN: other.id, CODEX_THREAD_ID: "lead-session" },
      cwd: repo.repo,
    })
    expect((await withManagedRunNext(otherCtx, [], action)).ok).toBe(false)
    expect(calls).toBe(1)
    expect(existsSync(join(runDir(ctx.home, other.id), "briefs"))).toBe(false)
    const created = await startTask(ctx, ["scoped inputs", "--title", "Scoped inputs"])
    expect(created.ok).toBe(true)
    expect(requiredRun(ctx.home, run.id).task).toBeTruthy()
    expect((await withManagedRunNext(ctx, [], action)).ok).toBe(true)
    expect(calls).toBe(2)
    endOwnedLead(ctx.home, run.id)
    updateRun(ctx.home, run.id, 1, {
      status: "stopped",
      lead: undefined,
      host: undefined,
      cleanup: {
        complete: true,
        remaining: [],
        unverified: [],
        errors: [],
        at: new Date().toISOString(),
      },
    })
    await releaseRunLeases(ctx, run.id, 1)
    const resumed = nextGeneration(ctx.home, run.id, 1, { status: "running" })
    updateRun(ctx.home, run.id, resumed.generation, {
      ...ownedLead(ctx.home, resumed),
      nativeSession: "lead-session",
    })
    expect((await withManagedRunNext(ctx, [], action)).ok).toBe(true)
    expect(calls).toBe(3)
    const taskId = requiredRun(ctx.home, run.id).task as string
    const taskRuntimeDir = requiredRun(ctx.home, run.id).taskRuntimeDir as string
    endOwnedLead(ctx.home, run.id)
    updateRun(ctx.home, run.id, resumed.generation, { status: "stopped", lead: undefined })
    await releaseRunLeases(ctx, run.id, resumed.generation)
    const builder = createRun(ctx.home, {
      agent: "codex",
      cwd: repo.repo,
      idempotencyKey: "fresh-builder",
      purpose: { kind: "task", task: taskId },
      nativeSession: "builder-session",
    })
    updateRun(ctx.home, builder.id, 1, { ...ownedLead(ctx.home, builder), status: "running" })
    const builderCtx = realCtx({
      env: { ...repo.env, QUALITYLAYER_RUN: builder.id, CODEX_THREAD_ID: "builder-session" },
      cwd: repo.repo,
    })
    const continued = await withManagedRunNext(builderCtx, [], async (inside) => {
      expect(inside.managedRunPurpose).toBe("task")
      expect(inside.managedBriefsDir).toBe(join(taskRuntimeDir, "briefs"))
      expect(inside.managedBriefsDir).not.toBe(expected)
      return { ok: true as const, data: {} }
    })
    expect(continued.ok).toBe(true)
    const foreign = createRun(ctx.home, {
      agent: "codex",
      cwd: repo.repo,
      idempotencyKey: "foreign-task",
      purpose: { kind: "task", task: `another-project~${taskId.split("~").at(-1)}` },
      nativeSession: "foreign-session",
    })
    updateRun(ctx.home, foreign.id, 1, { ...ownedLead(ctx.home, foreign), status: "running" })
    const foreignCtx = realCtx({
      env: { ...repo.env, QUALITYLAYER_RUN: foreign.id, CODEX_THREAD_ID: "foreign-session" },
      cwd: repo.repo,
    })
    let foreignAction = false
    const refused = await withManagedRunNext(foreignCtx, [], async () => {
      foreignAction = true
      return { ok: true as const, data: {} }
    })
    expect(refused.ok).toBe(false)
    expect(foreignAction).toBe(false)
  } finally {
    repo.cleanup()
  }
})

test("run generated-input directories reject symlink migration outside their exact grant", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    const outside = join(repo.root, "unrelated-inputs")
    mkdirSync(outside)
    symlinkSync(outside, join(runDir(ctx.home, run.id), "briefs"), "dir")
    await expect(runBriefsDirectory(ctx, run.id)).rejects.toThrow("must not redirect")
    let changed = false
    await expect(
      withManagedRunNext(ctx, [], async () => {
        changed = true
        return { ok: true as const, data: {} }
      }),
    ).rejects.toThrow("must not redirect")
    expect(changed).toBe(false)
  } finally {
    repo.cleanup()
  }
})

test("unbound hook events are recorded before task lookup", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordHook(
      ctx,
      { session_id: "lead-session", hook_event_name: "UserPromptSubmit", turn_id: "turn-one" },
      "",
    )
    const saved = readRun(ctx.home, run.id)
    expect(saved?.firstPromptAt).toBeDefined()
    expect(saved?.runEvents?.at(-1)?.event).toBe("UserPromptSubmit")
    expect(preciseStart(saved?.runEvents?.at(-1)?.caller)).toBeDefined()
    expect(saved?.task).toBeUndefined()
  } finally {
    repo.cleanup()
  }
})

test("only an accepted lead Stop after its prompt establishes a restart boundary", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session", turn_id: "one" }, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, { session_id: "lead-session", turn_id: "one" }, "Stop")
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
    await settleRunStop(ctx, stop, false)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(true)
    await recordRunHook(ctx, { session_id: "helper-session" }, "SubagentStop")
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(true)
    const blocked = await recordRunHook(ctx, { session_id: "lead-session", turn_id: "one" }, "Stop")
    await settleRunStop(ctx, blocked, true)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
    await recordRunHook(ctx, { session_id: "lead-session", turn_id: "two" }, "UserPromptSubmit")
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
  } finally {
    repo.cleanup()
  }
})

test("known lifecycle notices retain the actual Stop sequence, time and restart reservation", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session", turn_id: "one" }, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, { session_id: "lead-session", turn_id: "one" }, "Stop")
    await settleRunStop(ctx, stop, false)
    if (!stop) throw new Error("missing accepted Stop")
    await recordRunHook(ctx, { session_id: "helper-session" }, "SubagentStop")
    await recordRunHook(
      ctx,
      { session_id: "lead-session", notification_type: "idle_prompt" },
      "Notification",
    )
    await recordRunHook(ctx, { session_id: "lead-session", source: "compact" }, "SessionStart")
    expect(acceptedStopEvent(requiredRun(ctx.home, run.id))).toMatchObject({
      sequence: stop.sequence,
      at: stop.at,
    })
    expect(acceptedStopSequence(requiredRun(ctx.home, run.id))).toBe(stop.sequence)
    reserveRunRestart(ctx, run.id, run.generation, stop.sequence)
    await recordRunHook(ctx, { session_id: "helper-session" }, "SubagentStop")
    await recordRunHook(ctx, { session_id: "lead-session", source: "compact" }, "SessionStart")
    expect(requiredRun(ctx.home, run.id).guardedRestart).toEqual({
      sequence: stop.sequence,
      valid: true,
    })
  } finally {
    repo.cleanup()
  }
})

test("compacting by hand gives the finished turn back; a draft and later typing do not", async () => {
  const { repo, run, ctx } = await fixture("claude-code")
  const session = { session_id: "lead-session" }
  const now = () => acceptedStopSequence(requiredRun(ctx.home, run.id))
  const type = () => invalidateRunBoundary(ctx, run.id, run.generation)
  const compact = (trigger: "manual" | "auto") =>
    compactionStarts(ctx, { ...session, hook_event_name: "PreCompact", trigger })
  const compacted = async () => {
    await recordRunHook(ctx, session, "SubagentStop")
    await recordRunHook(ctx, { ...session, source: "compact" }, "SessionStart")
  }
  const finishTurn = async () => {
    await recordRunHook(ctx, session, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, session, "Stop")
    await settleRunStop(ctx, stop, false)
    return stop?.sequence
  }
  try {
    const first = await finishTurn()
    type()
    await compact("manual")
    expect(now()).toBeUndefined()
    await compacted()
    expect(now()).toBe(first)
    // A second compaction asked for by hand, with words typed while it runs.
    type()
    await compact("manual")
    type()
    await compacted()
    expect(now()).toBeUndefined()
    // Claude Code compacts by itself behind a draft: the draft still stands.
    await finishTurn()
    type()
    await compact("auto")
    await compacted()
    expect(now()).toBeUndefined()
    // Compacting in the middle of a turn ends nothing.
    await recordRunHook(ctx, session, "UserPromptSubmit")
    await recordRunHook(ctx, { ...session, tool_name: "Bash" }, "PostToolUse")
    type()
    await compact("manual")
    await compacted()
    expect(now()).toBeUndefined()
  } finally {
    repo.cleanup()
  }
})

test("Codex takes messages while it compacts by hand, so the finished turn counts at once", async () => {
  const { repo, run, ctx } = await fixture("codex")
  const session = { session_id: "lead-session" }
  const now = () => acceptedStopSequence(requiredRun(ctx.home, run.id))
  try {
    await recordRunHook(ctx, session, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, session, "Stop")
    await settleRunStop(ctx, stop, false)
    invalidateRunBoundary(ctx, run.id, run.generation)
    expect(now()).toBeUndefined()
    await compactionStarts(ctx, { ...session, hook_event_name: "PreCompact", trigger: "manual" })
    expect(now()).toBe(stop?.sequence)
    invalidateRunBoundary(ctx, run.id, run.generation)
    expect(now()).toBeUndefined()
  } finally {
    repo.cleanup()
  }
})

test("unknown activity, permissions, input and changed identities cannot hide behind lifecycle notices", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, { session_id: "lead-session" }, "Stop")
    await settleRunStop(ctx, stop, false)
    if (!stop) throw new Error("missing accepted Stop")
    const base = requiredRun(ctx.home, run.id)
    const notice = { ...stop, sequence: stop.sequence + 2, event: "SubagentStop" }
    for (const event of [
      "TerminalInput",
      "PermissionRequest",
      "PreToolUse",
      "PostToolUse",
      "UserPromptSubmit",
      "SessionEnd",
      "unknown",
    ])
      expect(
        acceptedStopEvent({
          ...base,
          runEvents: [stop, { ...stop, sequence: stop.sequence + 1, event }, notice],
        }),
      ).toBeUndefined()
    for (const notificationType of [undefined, "unknown", "permission_prompt"])
      expect(
        acceptedStopEvent({
          ...base,
          runEvents: [stop, { ...notice, event: "Notification", notificationType }],
        }),
      ).toBeUndefined()
    for (const patch of [{ nativeSession: "other" }, { generation: run.generation + 1 }])
      expect(acceptedStopEvent({ ...base, ...patch, runEvents: [stop, notice] })).toBeUndefined()
    expect(
      acceptedStopEvent({ ...base, runEvents: [stop, { ...notice, interrupted: true }] }),
    ).toBeUndefined()
  } finally {
    repo.cleanup()
  }
})

test("reserved Restart retains direct lead shutdown but helper shutdown and later turns invalidate it", async () => {
  const { repo, run, ctx } = await fixture()
  expect(ctx.home).toBe(repo.env.QUALITYLAYER_HOME as string)
  const reserve = async () => {
    updateRun(ctx.home, run.id, 1, { status: "running", guardedRestart: undefined })
    await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, { session_id: "lead-session" }, "Stop")
    await settleRunStop(ctx, stop, false)
    if (!stop) throw new Error("missing accepted fixture Stop")
    reserveRunRestart(ctx, run.id, 1, stop.sequence)
    return stop.sequence
  }
  const script = `import {recordRunHook} from ${JSON.stringify(join(import.meta.dir, "../../src/core/run/bind.ts"))}; import {realCtx} from ${JSON.stringify(join(import.meta.dir, "../../src/ctx.ts"))}; await recordRunHook(realCtx(),{session_id:"lead-session",hook_event_name:"SessionEnd"},"");`
  try {
    const sequence = await reserve()
    const env = { ...repo.env, QUALITYLAYER_RUN: run.id, CODEX_THREAD_ID: "lead-session" }
    const child = Bun.spawn([process.execPath, "-e", script], {
      env,
      cwd: repo.repo,
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(await child.exited).toBe(0)
    expect(requiredRun(ctx.home, run.id).guardedRestart).toEqual({ sequence, valid: true })
    expect(requiredRun(ctx.home, run.id).runEvents?.at(-1)?.event).toBe("SessionEnd")
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
    await reserve()
    // A helper's shutdown. On Unix it is a hook from deeper in the lead's tree. A Windows run knows
    // only whether a chain of shells reaches its lead, so there a helper is told by its own session.
    const helper =
      process.platform === "win32"
        ? Bun.spawn(
            [
              process.execPath,
              "-e",
              script.replace('session_id:"lead-session"', 'session_id:"helper-session"'),
            ],
            { env, cwd: repo.repo, stdout: "pipe", stderr: "pipe" },
          )
        : Bun.spawn(
            [
              process.execPath,
              "-e",
              `const p=Bun.spawn([${JSON.stringify(process.execPath)},"-e",${JSON.stringify(script)}],{env:process.env,stdout:"inherit",stderr:"inherit"});process.exit(await p.exited)`,
            ],
            { env, cwd: repo.repo, stdout: "pipe", stderr: "pipe" },
          )
    expect(await helper.exited).toBe(0)
    expect(requiredRun(ctx.home, run.id).guardedRestart?.valid).toBe(false)
    await reserve()
    await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")
    expect(requiredRun(ctx.home, run.id).guardedRestart?.valid).toBe(false)
    await reserve()
    invalidateRunBoundary(ctx, run.id, 1)
    expect(requiredRun(ctx.home, run.id).guardedRestart?.valid).toBe(false)
  } finally {
    repo.cleanup()
  }
})

test("a direct native capture refuses a conflicting session lease before committing its UUID", async () => {
  const { repo, run, ctx } = await fixture()
  expect(ctx.home).toBe(repo.env.QUALITYLAYER_HOME as string)
  try {
    const other = createRun(ctx.home, {
      agent: "codex",
      cwd: repo.repo,
      purpose: { kind: "new-task", request: "other" },
      idempotencyKey: "other",
      nativeSession: "occupied",
    })
    await acquireRunLeases(ctx, other, { checkout: repo.repo, session: "occupied" })
    updateRun(ctx.home, run.id, 1, { nativeSession: undefined })
    const script = `import {recordRunHook} from ${JSON.stringify(join(import.meta.dir, "../../src/core/run/bind.ts"))};import {realCtx} from ${JSON.stringify(join(import.meta.dir, "../../src/ctx.ts"))};await recordRunHook(realCtx(),{session_id:"occupied",hook_event_name:"SessionStart"},"");`
    const child = Bun.spawn([process.execPath, "-e", script], {
      env: { ...repo.env, QUALITYLAYER_RUN: run.id },
      cwd: repo.repo,
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(await child.exited).not.toBe(0)
    expect(requiredRun(ctx.home, run.id).nativeSession).toBeUndefined()
    expect(requiredRun(ctx.home, run.id).runEvents?.at(-1)?.event).toBe("SessionStart")
  } finally {
    repo.cleanup()
  }
})

test("a direct lead worktree hook records the actual canonical checkout and moves its lease", async () => {
  const { repo, run, ctx } = await fixture()
  expect(ctx.home).toBe(repo.env.QUALITYLAYER_HOME as string)
  try {
    const cwd = join(repo.root, "actual-worktree")
    await repo.git(["worktree", "add", "-b", "actual-native-branch", cwd])
    await acquireRunLeases(ctx, run, { checkout: repo.repo, session: "lead-session" })
    const script = `import {recordRunHook} from ${JSON.stringify(join(import.meta.dir, "../../src/core/run/bind.ts"))};import {realCtx} from ${JSON.stringify(join(import.meta.dir, "../../src/ctx.ts"))};await recordRunHook(realCtx(),{session_id:"lead-session",hook_event_name:"SessionStart",cwd:${JSON.stringify(cwd)}},"");`
    const child = Bun.spawn([process.execPath, "-e", script], {
      env: { ...repo.env, QUALITYLAYER_RUN: run.id },
      cwd,
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(await child.exited).toBe(0)
    expect(requiredRun(ctx.home, run.id).cwd).toBe(cwd)
    expect(requiredRun(ctx.home, run.id).branch).toBe("actual-native-branch")
    const rows = await Bun.file(join(ctx.home, "runs", "leases.json")).json()
    expect(rows).toEqual([
      { run: run.id, generation: 1, checkout: cwd, session: "lead-session", branch: false },
    ])
  } finally {
    repo.cleanup()
  }
})

test("permission waits hold three seconds and activity clears them", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(
      ctx,
      { session_id: "lead-session", permission_mode: "on-request" },
      "PermissionRequest",
    )
    const waiting = requiredRun(ctx.home, run.id)
    const since = Date.parse(waiting.waitSince ?? "")
    expect(runAttention(waiting, since + 2999)).toBe("clear")
    expect(runAttention(waiting, since + 3000)).toBe("waiting")
    expect(waiting.permissionMode).toBe("on-request")
    await recordRunHook(ctx, { session_id: "lead-session" }, "PreToolUse")
    expect(runAttention(requiredRun(ctx.home, run.id), since + 4000)).toBe("clear")
    await recordRunHook(
      ctx,
      {
        session_id: "lead-session",
        notification_type: "idle_prompt",
        message: "permission perhaps",
      },
      "Notification",
    )
    expect(runAttention(requiredRun(ctx.home, run.id), since + 4000)).toBe("clear")
  } finally {
    repo.cleanup()
  }
})

test("Copilot's actual permission notification waits, but idle and helper notifications do not", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    updateRun(ctx.home, run.id, run.generation, { agent: "copilot" })
    const copilot = realCtx({
      cwd: repo.repo,
      env: {
        ...repo.env,
        QUALITYLAYER_RUN: run.id,
        QUALITYLAYER_AGENT: "copilot",
        QUALITYLAYER_SESSION: "lead-session",
      },
    })
    await recordRunHook(
      copilot,
      { session_id: "helper-session", notification_type: "permission_prompt" },
      "Notification",
    )
    expect(requiredRun(ctx.home, run.id).waitSince).toBeUndefined()
    await recordRunHook(
      copilot,
      { session_id: "lead-session", notification_type: "permission_prompt" },
      "Notification",
    )
    const waiting = requiredRun(ctx.home, run.id)
    const since = Date.parse(waiting.waitSince ?? "")
    expect(Number.isFinite(since)).toBe(true)
    expect(runAttention(waiting, since + 3000)).toBe("waiting")
    await recordRunHook(copilot, { session_id: "lead-session" }, "PreToolUse")
    expect(requiredRun(ctx.home, run.id).waitSince).toBeUndefined()
    await recordRunHook(
      copilot,
      { session_id: "lead-session", notification_type: "idle_prompt" },
      "Notification",
    )
    expect(requiredRun(ctx.home, run.id).waitSince).toBeUndefined()
  } finally {
    repo.cleanup()
  }
})

test("non-lead helper hooks and unrelated lead notices cannot resolve a lead permission wait", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session" }, "PermissionRequest")
    const since = requiredRun(ctx.home, run.id).waitSince
    expect(since).toBeDefined()
    for (const event of ["PreToolUse", "PostToolUse", "Stop", "Notification", "SessionEnd"]) {
      await recordRunHook(ctx, { session_id: "helper-session" }, event)
      expect(requiredRun(ctx.home, run.id).waitSince).toBe(since)
    }
    await recordRunHook(
      ctx,
      { session_id: "lead-session", notification_type: "idle_prompt" },
      "Notification",
    )
    expect(requiredRun(ctx.home, run.id).waitSince).toBe(since)
    await recordRunHook(ctx, { session_id: "lead-session" }, "PostToolUse")
    expect(requiredRun(ctx.home, run.id).waitSince).toBeUndefined()
  } finally {
    repo.cleanup()
  }
})

test("a helper session's next fails before the action changes state", async () => {
  const { repo, ctx } = await fixture()
  try {
    let calls = 0
    const action = async () => {
      calls++
      return { ok: true as const, data: {} }
    }
    const helperCtx = realCtx({
      env: {
        ...repo.env,
        QUALITYLAYER_RUN: ctx.env.get("QUALITYLAYER_RUN"),
        CODEX_THREAD_ID: "helper-session",
      },
      cwd: repo.repo,
    })
    expect((await withManagedRunNext(helperCtx, [], action)).ok).toBe(false)
    expect(calls).toBe(0)
    expect((await withManagedRunNext(ctx, [], action)).ok).toBe(true)
    expect(calls).toBe(1)
  } finally {
    repo.cleanup()
  }
})

test("resumed generation never inherits the previous turn boundary", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, { session_id: "lead-session" }, "Stop")
    await settleRunStop(ctx, stop, false)
    endOwnedLead(ctx.home, run.id)
    updateRun(ctx.home, run.id, 1, {
      status: "stopped",
      lead: undefined,
      host: undefined,
      cleanup: {
        complete: true,
        remaining: [],
        unverified: [],
        errors: [],
        at: new Date().toISOString(),
      },
    })
    const resumed = nextGeneration(ctx.home, run.id, 1, { status: "running" })
    expect(acceptedTurnBoundary(resumed)).toBe(false)
    await settleRunStop(ctx, stop, false)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
    expect(readFileSync(join(ctx.home, "runs", run.id, "run.json"), "utf8")).not.toContain(
      "QUALITYLAYER_RUN_OWNER",
    )
  } finally {
    repo.cleanup()
  }
})

test("attention scanner handles split OSC, BEL and nonattention OSC without retaining output", () => {
  const scan = new AttentionSignals()
  const bytes = (value: string) => new TextEncoder().encode(value)
  expect(scan.push(bytes("\x1b]9;answer"))).toBe(false)
  expect(scan.push(bytes(" here\x1b"))).toBe(false)
  expect(scan.push(bytes("\\"))).toBe(true)
  expect(scan.push(bytes("\x1b]777;notify;title;body\x07"))).toBe(true)
  expect(scan.push(bytes("\x1b]0;window title\x07"))).toBe(false)
  expect(scan.push(bytes("ordinary\x07"))).toBe(true)
  expect(scan.push(bytes(`\x1b]0;${"x".repeat(100000)}\x07`))).toBe(false)
})

test("ordinary terminal input and Esc cannot preserve an accepted restart boundary", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, { session_id: "lead-session" }, "Stop")
    await settleRunStop(ctx, stop, false)
    invalidateRunBoundary(ctx, run.id, run.generation)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
    const interrupted = await recordRunHook(
      ctx,
      { session_id: "lead-session", reason: "user_interrupt" },
      "Stop",
    )
    await settleRunStop(ctx, interrupted, false)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
  } finally {
    repo.cleanup()
  }
})

test("two delayed New task leads bind their own created tasks through production next", async () => {
  const fixtures = await Promise.all([fixture(), fixture()])
  try {
    for (const item of fixtures) {
      updateRun(item.ctx.home, item.run.id, 1, {
        startedAt: new Date(Date.now() - 120000).toISOString(),
      })
    }
    const replies = await Promise.all(
      fixtures.map((item, index) =>
        startTask(item.ctx, [`bind ${index}`, "--title", `Bound ${index}`]),
      ),
    )
    for (const [index, item] of fixtures.entries()) {
      const reply = replies[index]
      if (!reply) throw new Error("fixture reply missing")
      if (!reply.ok) throw new Error(reply.error.message)
      const run = requiredRun(item.ctx.home, item.run.id)
      expect(run.task).toContain(String(reply.data.task))
      expect(run.taskRuntimeDir).toStartWith(item.ctx.home)
      const other = fixtures[1 - index]
      if (!other) throw new Error("other fixture missing")
      expect(run.task).not.toEqual(requiredRun(other.ctx.home, other.run.id).task)
    }
  } finally {
    for (const item of fixtures) item.repo.cleanup()
  }
})

test("a bound managed planner accepts the skill's explicit named or unnamed Implement entry", async () => {
  const output = spyOn(process.stdout, "write").mockImplementation(() => true)
  try {
    for (const entry of ["named", "unnamed"] as const) {
      const { repo, run, ctx } = await fixture()
      try {
        const created = await startTask(ctx, ["explicit build entry"])
        if (!created.ok) throw new Error(created.error.message)
        const resolved = await resolveRepo(ctx)
        if (!resolved.ok) throw new Error(resolved.error.message)
        let task = await loadTask(ctx, resolved.data, String(created.data.task))
        if (!task) throw new Error("fixture task missing")
        // The person approves the written Plan at its gate, which moves the task to Implement.
        const plan = join(task.dir, "01-plan.md")
        await ctx.fs.writeFile(plan, replaceBody(await ctx.fs.readFile(plan), TASK_PLAN))
        const agents = join(task.dir, "agents/01-plan.md")
        await ctx.fs.writeFile(agents, keepRequest(await ctx.fs.readFile(agents), TASK_PLAN_AGENTS))
        expect((await open(ctx, task, "01-plan.md")).ok).toBe(true)
        expect((await record(ctx, task, "approved", { by: "cockpit" })).ok).toBe(true)
        const gate = await readGate(ctx, task)
        if (!gate) throw new Error("the Plan's approval is missing")
        expect((await settle(ctx, task, gate)).ok).toBe(true)
        task = (await loadTask(ctx, resolved.data, task.slug)) ?? task
        // Reading changes nothing: the compass names the build's entry as a move.
        for (const read of [ctx, forTask(ctx, task.slug)]) {
          const stopped = await nextCmd(read, [])
          expect(stopped).toMatchObject({ ok: true, data: { step: "implement" } })
          if (!stopped.ok) throw new Error(stopped.error.message)
          expect(stopped.data.moves.map((move) => move.command).join("\n")).toContain("build start")
        }
        const before = (await readEvents(ctx, task)).filter(
          (e) => e.event === "implement_stop_shown",
        )
        let printed = ""
        output.mockImplementation((chunk) => {
          printed += String(chunk)
          return true
        })
        const exitCode = await runCli(
          ["build", "start", "--json", ...(entry === "named" ? ["--task", task.slug] : [])],
          admitted(ctx),
        )
        expect(exitCode).toBe(0)
        const continued = JSON.parse(printed) as {
          ok: boolean
          phase?: string
          task?: string
          stop?: string
        }
        expect(continued).toMatchObject({ ok: true, phase: "implement", task: task.slug })
        expect(continued.stop).toBeUndefined()
        expect(
          (await readEvents(ctx, task)).filter((e) => e.event === "implement_stop_shown"),
        ).toHaveLength(before.length)
        expect(requiredRun(ctx.home, run.id).task).toContain(task.slug)
      } finally {
        repo.cleanup()
      }
    }
  } finally {
    output.mockRestore()
  }
})

test("managed explicit task selection refuses mismatches before the action and leaves implicit next as planning", async () => {
  const { repo, ctx } = await fixture()
  try {
    const created = await startTask(ctx, ["bound task selection"])
    if (!created.ok) throw new Error(created.error.message)
    const slug = String(created.data.task)
    let calls = 0
    // Only an explicit build entry (`build start`, or the task named) enters the build; a bare
    // command stays the planner's.
    const action = async (inside: typeof ctx) => {
      calls++
      return {
        ok: true as const,
        data: { task: undefined, entry: inside.managedBuildEntry === true },
      }
    }
    expect(await withManagedRunNext(ctx, [], action)).toMatchObject({
      ok: true,
      data: { entry: false },
    })
    expect(await withManagedRunNext(ctx, ["--implement"], action)).toMatchObject({
      ok: true,
      data: { entry: true },
    })
    expect(await withManagedRunNext({ ...ctx, invocationTask: slug }, [], action)).toMatchObject({
      ok: true,
      data: { entry: true },
    })
    const before = calls
    expect((await withManagedRunNext(ctx, ["--task", "wrong-task"], action)).ok).toBe(false)
    expect((await withManagedRunNext(forTask(ctx, "wrong-task"), [], action)).ok).toBe(false)
    expect(
      (await withManagedRunNext({ ...ctx, invocationTask: "wrong-task" }, [], action)).ok,
    ).toBe(false)
    expect(calls).toBe(before)
  } finally {
    repo.cleanup()
  }
})

test("explicit managed build entry cannot bypass native session or generation validation", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    let calls = 0
    const action = async () => {
      calls++
      return { ok: true as const, data: {} }
    }
    expect(
      await withManagedRunNext(ctx, ["--implement"], async (inside) => {
        expect(inside.managedBuildEntry).toBe(false)
        return { ok: true as const, data: {} }
      }),
    ).toMatchObject({ ok: true })
    const created = await startTask(ctx, ["validate build owner"])
    if (!created.ok) throw new Error(created.error.message)
    const explicit = { ...ctx, invocationTask: String(created.data.task) }
    const wrong = {
      ...explicit,
      env: {
        cwd: ctx.env.cwd,
        get: (name: string) => (name === "CODEX_THREAD_ID" ? "helper-session" : ctx.env.get(name)),
      },
    }
    expect((await withManagedRunNext(wrong, ["--implement"], action)).ok).toBe(false)
    updateRun(ctx.home, run.id, 1, { nativeSession: undefined })
    expect((await withManagedRunNext(explicit, ["--implement"], action)).ok).toBe(false)
    updateRun(ctx.home, run.id, 1, { nativeSession: "lead-session" })
    const stale = {
      ...explicit,
      fs: {
        ...ctx.fs,
        withLock: async <T>(path: string, locked: () => Promise<T>) => {
          if (path.endsWith(".bind.lock")) {
            writeFileSync(
              join(runDir(ctx.home, run.id), "run.json"),
              JSON.stringify({ ...requiredRun(ctx.home, run.id), generation: 2 }),
            )
          }
          return ctx.fs.withLock(path, locked)
        },
      },
    }
    expect((await withManagedRunNext(stale, ["--implement"], action)).ok).toBe(false)
    expect(calls).toBe(0)
  } finally {
    repo.cleanup()
  }
})

test("a managed New task stays its planner after binding; a build run is refused until the Plan is approved", async () => {
  const { repo, run, ctx } = await fixture()
  const seven = ctx
  try {
    const created = await startTask(seven, ["count lines", "--title", "Line count"])
    if (!created.ok) throw new Error(created.error.message)
    expect(created.data.phase).toBe("plan")
    expect(requiredRun(ctx.home, run.id).task).toContain(String(created.data.task))
    const again = await nextCmd(seven, [])
    if (!again.ok) throw new Error(again.error.message)
    expect(again.data.step).toBe("plan")
    expect(again.data.task).toBe(String(created.data.task))
    endOwnedLead(ctx.home, run.id)
    updateRun(ctx.home, run.id, 1, { status: "stopped", lead: undefined })
    await releaseRunLeases(ctx, run.id, 1)
    const build = createRun(ctx.home, {
      agent: "codex",
      cwd: repo.repo,
      idempotencyKey: "early-build",
      purpose: { kind: "task", task: requiredRun(ctx.home, run.id).task as string },
      nativeSession: "lead-session",
    })
    updateRun(ctx.home, build.id, 1, { status: "running", ...ownedLead(ctx.home, build) })
    const builderCtx = {
      ...seven,
      env: {
        get: (name: string) => (name === "QUALITYLAYER_RUN" ? build.id : seven.env.get(name)),
        cwd: seven.env.cwd,
      },
    }
    const builder = await withManagedRunNext(builderCtx, ["--implement"], (inside) =>
      buildStartVerb(inside),
    )
    expect(builder.ok).toBe(false)
    if (builder.ok) throw new Error("the build started before the Plan's approval")
    expect(builder.error.message).toContain(`${String(created.data.task)} is at Plan`)
  } finally {
    repo.cleanup()
  }
})

test("typing on after the first keystroke records one input event and leaves run.json alone", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, { session_id: "lead-session" }, "Stop")
    await settleRunStop(ctx, stop, false)
    invalidateRunBoundary(ctx, run.id, run.generation)
    const first = requiredRun(ctx.home, run.id)
    const file = join(runDir(ctx.home, run.id), "run.json")
    const written = readFileSync(file, "utf8")
    invalidateRunBoundary(ctx, run.id, run.generation)
    invalidateRunBoundary(ctx, run.id, run.generation)
    expect(readFileSync(file, "utf8"), "later keystrokes do not rewrite the record").toBe(written)
    expect(requiredRun(ctx.home, run.id).eventSequence).toBe(first.eventSequence)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
    const lastInputAt = Date.parse(first.runEvents?.at(-1)?.at ?? "") + 1000
    invalidateRunBoundary(ctx, run.id, run.generation, false, lastInputAt)
    const refreshed = requiredRun(ctx.home, run.id)
    expect(refreshed.eventSequence).toBe(first.eventSequence)
    expect(refreshed.runEvents?.at(-1)?.at).toBe(new Date(lastInputAt).toISOString())
    // A new accepted Stop makes the next keystroke count again.
    const again = await recordRunHook(ctx, { session_id: "lead-session" }, "Stop")
    await settleRunStop(ctx, again, false)
    invalidateRunBoundary(ctx, run.id, run.generation, false, lastInputAt)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(true)
    invalidateRunBoundary(ctx, run.id, run.generation)
    expect(requiredRun(ctx.home, run.id).runEvents?.at(-1)?.event).toBe("TerminalInput")
    expect(requiredRun(ctx.home, run.id).eventSequence).toBeGreaterThan(first.eventSequence ?? 0)
  } finally {
    repo.cleanup()
  }
})

test("Stop finalization cannot overwrite a later terminal input or helper event", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")
    const stop = await recordRunHook(ctx, { session_id: "lead-session" }, "Stop")
    invalidateRunBoundary(ctx, run.id, 1)
    const before = requiredRun(ctx.home, run.id)
    updateRun(ctx.home, run.id, 1, (fresh) => {
      expect(fresh.eventSequence).toBe(before.eventSequence)
      expect(fresh.runEvents?.at(-1)?.event).toBe("TerminalInput")
      return { permissionMode: "on-request" }
    })
    await settleRunStop(ctx, stop, false)
    expect(requiredRun(ctx.home, run.id).runEvents?.at(-1)?.event).toBe("TerminalInput")
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
    const again = await recordRunHook(ctx, { session_id: "lead-session" }, "Stop")
    await recordRunHook(ctx, { session_id: "helper-session" }, "PreToolUse")
    await settleRunStop(ctx, again, false)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
  } finally {
    repo.cleanup()
  }
})

test("run events are byte capped while a long turn retains its prompt boundary", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session", turn_id: "long" }, "UserPromptSubmit")
    for (let i = 0; i < 100; i++)
      await recordRunHook(
        ctx,
        { session_id: "lead-session", turn_id: "long", permission_mode: "m".repeat(256) },
        "PreToolUse",
      )
    const stop = await recordRunHook(ctx, { session_id: "lead-session", turn_id: "long" }, "Stop")
    await settleRunStop(ctx, stop, false)
    const saved = requiredRun(ctx.home, run.id)
    expect(Buffer.byteLength(JSON.stringify(saved.runEvents))).toBeLessThanOrEqual(16384)
    expect(saved.eventSequence).toBe(102)
    expect(saved.runEvents?.some((row) => row.event === "UserPromptSubmit")).toBe(false)
    expect(acceptedTurnBoundary(saved)).toBe(true)
  } finally {
    repo.cleanup()
  }
})

test("a bound run refuses a second task before production next writes it", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    const first = await startTask(ctx, ["first bind", "--title", "First"])
    expect(first.ok).toBe(true)
    const before = requiredRun(ctx.home, run.id)
    const second = await startTask(ctx, ["other bind", "--title", "Other"])
    expect(second.ok).toBe(false)
    expect(requiredRun(ctx.home, run.id).task).toBe(before.task)
    expect((await ctx.fs.readdir(join(repo.repo, "docs", "plans"))).length).toBe(1)
  } finally {
    repo.cleanup()
  }
})

test("reviewer environment removes run identity and retains inherited cleanup ownership", () => {
  const previous = process.env.QUALITYLAYER_RUN
  const owner = process.env.QUALITYLAYER_RUN_OWNER
  try {
    process.env.QUALITYLAYER_RUN = "fixture-run"
    process.env.QUALITYLAYER_RUN_OWNER = "a".repeat(64)
    const env = reviewerEnv()
    expect(env.QUALITYLAYER_RUN).toBeUndefined()
    expect(env.QUALITYLAYER_RUN_OWNER).toBe("a".repeat(64))
  } finally {
    if (previous === undefined) delete process.env.QUALITYLAYER_RUN
    else process.env.QUALITYLAYER_RUN = previous
    if (owner === undefined) delete process.env.QUALITYLAYER_RUN_OWNER
    else process.env.QUALITYLAYER_RUN_OWNER = owner
  }
})

test("managed task notices do not announce a permission wait twice or accept a blocked Stop", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    const created = await startTask(ctx, ["notice source", "--title", "Notice"])
    expect(created.ok).toBe(true)
    const saved = requiredRun(ctx.home, run.id)
    if (!saved.taskRuntimeDir) throw new Error("task did not bind")
    const probe = { mtime: () => null, alive: () => true, tail: () => "" }
    await recordHook(
      ctx,
      { session_id: "lead-session", hook_event_name: "PermissionRequest" },
      "",
      () => process.pid,
    )
    expect((await readLive(ctx, { runtimeDir: saved.taskRuntimeDir }, probe))?.end).toBeNull()
    await recordHook(
      ctx,
      { session_id: "lead-session", hook_event_name: "Stop" },
      "",
      () => process.pid,
    )
    expect((await readLive(ctx, { runtimeDir: saved.taskRuntimeDir }, probe))?.end).toBeNull()
  } finally {
    repo.cleanup()
  }
})

test("Codex captures the native session from a direct lead hook, never a helper's first hook", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    updateRun(ctx.home, run.id, 1, { nativeSession: undefined })
    const root = join(import.meta.dir, "..", "..", "src")
    const hook = (session: string) =>
      `import {recordRunHook} from ${JSON.stringify(join(root, "core", "run", "bind.ts"))}; import {realCtx} from ${JSON.stringify(join(root, "ctx.ts"))}; await recordRunHook(realCtx(), {session_id:${JSON.stringify(session)},hook_event_name:"SessionStart"}, "");`
    const env = { ...repo.env, QUALITYLAYER_RUN: run.id }
    const nested = Bun.spawn(
      [
        process.execPath,
        "-e",
        `const child = Bun.spawn([${JSON.stringify(process.execPath)}, "-e", ${JSON.stringify(hook("helper-session"))}], {env:process.env}); process.exit(await child.exited);`,
      ],
      { cwd: repo.repo, env, stdout: "pipe", stderr: "pipe" },
    )
    expect(await nested.exited).toBe(0)
    expect(requiredRun(ctx.home, run.id).nativeSession).toBeUndefined()
    // Unix records the nested hook as not the lead's. A Windows run knows a hook only through a
    // chain of shells to its lead: a program between them is no chain, and nothing is recorded.
    expect(requiredRun(ctx.home, run.id).runEvents?.at(-1)?.lead).toBe(
      process.platform === "win32" ? undefined : false,
    )
    const direct = Bun.spawn([process.execPath, "-e", hook("lead-session")], {
      cwd: repo.repo,
      env,
      stdout: "pipe",
      stderr: "pipe",
    })
    expect(await direct.exited).toBe(0)
    expect(requiredRun(ctx.home, run.id).nativeSession).toBe("lead-session")
    expect(requiredRun(ctx.home, run.id).runEvents?.at(-1)?.lead).toBe(true)
  } finally {
    repo.cleanup()
  }
})

test("a native session match outside the precise lead process tree cannot bind", async () => {
  const { repo, run, ctx } = await fixture()
  const child = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 1000)"], {
    env: repo.env,
    stdout: "ignore",
    stderr: "ignore",
  })
  try {
    // On Windows the unrelated process is in the run's Job too: only its place in the tree is wrong.
    updateRun(ctx.home, run.id, 1, ownedLead(ctx.home, run, "descendant", child.pid))
    let changed = false
    const result = await withManagedRunNext(ctx, [], async () => {
      changed = true
      return { ok: true, data: {} }
    })
    expect(result.ok).toBe(false)
    expect(changed).toBe(false)
    expect(await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")).toBeNull()
    expect(requiredRun(ctx.home, run.id).runEvents).toBeUndefined()
  } finally {
    child.kill()
    await child.exited
    repo.cleanup()
  }
})

// A compiled hook call takes 3 to 7 s on a Windows runner and a proof makes several in a row.
async function until(check: () => boolean, timeout = 10000) {
  const end = Date.now() + budget(timeout)
  while (!check()) {
    if (Date.now() >= end) throw new Error("compiled hook proof timed out")
    await Bun.sleep(20)
  }
}

async function finishedHost(home: string, id: string) {
  const run = requiredRun(home, id)
  const owned = run.host
  const host = readHost(home, id)
  if (!owned || !preciseStart(owned) || !host || owned.pid !== host.pid)
    throw new Error("compiled fixture host has no recorded precise identity")
  const gone = () => identityState(owned) === "dead"
  const token = join(home, "runs", id, "token")
  await until(() => gone() && !existsSync(host.socket) && !existsSync(token), 5000)
  expect(gone()).toBe(true)
  expect(existsSync(host.socket)).toBe(false)
  expect(existsSync(token)).toBe(false)
  if (run.taskRuntimeDir && run.nativeSession)
    expect(
      existsSync(join(run.taskRuntimeDir, "live", keyOf(run.nativeSession), "process-gone.json")),
    ).toBe(true)
}

async function stopFixtureHost(
  home: string,
  id: string,
  generation: number,
  connection?: Awaited<ReturnType<typeof connectHost>>,
) {
  const owned = requiredRun(home, id).host
  if (!owned || !preciseStart(owned))
    throw new Error("fixture host has no precise ownership witness")
  await until(() => readHost(home, id)?.status === "running" || identityState(owned) === "dead")
  if (identityState(owned) === "dead") return
  if (identityState(owned) !== "live") throw new Error("fixture host identity remains unverified")
  const host = readHost(home, id)
  if (
    host?.pid !== owned.pid ||
    host.processStart !== owned.processStart ||
    host.pidDomain !== owned.pidDomain ||
    host.run !== id ||
    host.generation !== generation ||
    requiredRun(home, id).generation !== generation
  )
    throw new Error("fixture host tuple changed before Stop")
  const control = connection ?? (await connectHost(home, id))
  try {
    control.send({ type: "control", generation: host.generation, action: "stop" })
    await until(() => requiredRun(home, id).status === "stopped", 12000)
    expect(requiredRun(home, id).cleanup?.complete).toBe(true)
  } finally {
    if (!connection) control.close()
  }
}

function removeFinishedFixture(
  repo: Awaited<ReturnType<typeof tmpRepo>>,
  home: string,
  id: string,
) {
  const owned = readRun(home, id)?.host
  const host = readHost(home, id)
  if (
    owned &&
    (identityState(owned) !== "dead" ||
      !host ||
      existsSync(host.socket) ||
      existsSync(join(home, "runs", id, "token")))
  )
    throw new Error("refusing to delete an unfinalized owned host fixture")
  repo.cleanup()
}

async function bindingProof(body: () => Promise<void>, teardown: (() => void | Promise<void>)[]) {
  const errors: unknown[] = []
  try {
    await body()
  } catch (error) {
    errors.push(error)
  }
  for (const step of teardown) {
    try {
      await step()
    } catch (error) {
      errors.push(error)
    }
  }
  if (errors.length === 1) throw errors[0]
  if (errors.length > 1)
    throw new AggregateError(
      errors,
      `Binding proof and teardown failed: ${errors.map((error) => String(error)).join("; ")}`,
    )
}

// Darwin only: an exited child its parent has not reaped (a zombie) is a POSIX process state, and the
// case under test is libproc answering ESRCH for one (processes.ts). Windows has no zombies: an exited
// process is gone once its handles close.
test.skipIf(process.platform !== "darwin")(
  "host finalization accepts an owned unreaped zombie only after socket and token removal",
  async () => {
    const repo = await tmpRepo()
    const home = repo.env.QUALITYLAYER_HOME as string
    const python = Bun.which("python3")
    if (!python) {
      repo.cleanup()
      throw new Error("python3 is required for the owned host zombie proof")
    }
    const parent = Bun.spawn(
      [
        python,
        "-u",
        "-c",
        "import os, sys\nr, w = os.pipe()\npid = os.fork()\nif pid == 0:\n os.close(w)\n os.read(r, 1)\n os._exit(0)\nos.close(r)\nprint(pid, flush=True)\nsys.stdin.readline()\nos.write(w, b'x')\nos.close(w)\nos.waitid(os.P_PID, pid, os.WEXITED | os.WNOWAIT)\nprint('zombie', flush=True)\nsys.stdin.readline()\nos.waitpid(pid, 0)",
      ],
      { env: repo.env, stdin: "pipe", stdout: "pipe", stderr: "pipe" },
    )
    const output = parent.stdout.getReader()
    const buffered = { text: "" }
    let stderr = ""
    const stderrDone = parent.stderr.pipeTo(
      new WritableStream<Uint8Array>({
        write(chunk) {
          stderr = (stderr + new TextDecoder().decode(chunk)).slice(-2048)
        },
      }),
    )
    try {
      const pid = Number(await fixtureLine(output, buffered))
      expect(pid).toBeGreaterThan(0)
      const owned = processIdentity(pid, "host")
      if (!owned?.nativeStart) throw new Error("owned fixture child has no native identity")
      expect(identityState(owned)).toBe("live")
      const run = createRun(home, {
        agent: "codex",
        cwd: repo.repo,
        purpose: { kind: "new-task", request: "host zombie finalization" },
        idempotencyKey: "host-zombie-finalization",
      })
      const runtime = join(home, "fixture-runtime")
      const marker = join(runtime, "live", keyOf("fixture-session"), "process-gone.json")
      mkdirSync(join(runtime, "live", keyOf("fixture-session")), { recursive: true })
      writeFileSync(marker, "{}\n")
      updateRun(home, run.id, 1, {
        host: owned,
        status: "stopped",
        taskRuntimeDir: runtime,
        nativeSession: "fixture-session",
      })
      const socket = join(repo.root, "fixture-host.socket")
      const token = join(home, "runs", run.id, "token")
      writeFileSync(socket, "fixture socket")
      writeFileSync(token, "fixture token", { mode: 0o600 })
      writeHost(home, run.id, {
        protocol: 1,
        run: run.id,
        generation: 1,
        pid,
        processStart: owned.processStart,
        pidDomain: owned.pidDomain,
        socket,
        tokenHash: "fixture-token-hash",
        agent: "codex",
        cwd: repo.repo,
        startedAt: new Date().toISOString(),
        status: "stopped",
      })
      parent.stdin.write("exit\n")
      expect(await fixtureLine(output, buffered)).toBe("zombie")
      expect(pidAlive(pid)).toBe(true)
      expect(processIdentity(pid, "host")).toBeNull()
      expect(identityState(owned)).toBe("dead")
      let finished = false
      const completion = finishedHost(home, run.id).then(() => {
        finished = true
      })
      await Bun.sleep(50)
      expect(finished).toBe(false)
      rmSync(socket)
      await Bun.sleep(50)
      expect(finished).toBe(false)
      rmSync(token)
      await completion
      expect(finished).toBe(true)
      expect(pidAlive(pid)).toBe(true)
      parent.stdin.write("reap\n")
      parent.stdin.end()
      expect(await parent.exited).toBe(0)
      expect(pidAlive(pid)).toBe(false)
    } catch (error) {
      console.error(`Owned zombie fixture failed: parentExit=${parent.exitCode}; stderr=${stderr}`)
      throw error
    } finally {
      output.releaseLock()
      parent.stdin.end()
      if (pidAlive(parent.pid)) parent.kill("SIGKILL")
      await parent.exited
      await stderrDone
      repo.cleanup()
    }
  },
)

test("compiled existing hooks capture, fold, wait and bind through a real detached host", async () => {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const replyFile = join(repo.root, "hook-reply.json")
  const run = createRun(home, {
    agent: "codex",
    cwd: repo.repo,
    purpose: { kind: "new-task", request: "start feature: compiled binding" },
    idempotencyKey: "compiled-binding",
  })
  const program = fakeExecutable(
    repo.root,
    "binding-agent",
    `
    import {writeFileSync,renameSync} from "node:fs";
    process.stdin.setRawMode(true);
    let pending="";
    let chain=Promise.resolve();
    process.stdin.on("data", bytes=>{
      pending+=bytes.toString();
      while(pending.includes("\\n")) {
        const index=pending.indexOf("\\n");const line=pending.slice(0,index);pending=pending.slice(index+1);
        chain=chain.then(async()=>{
          const request=JSON.parse(line);
          const child=Bun.spawn([${JSON.stringify(BINARY)},...request.args], {env:{...process.env,CODEX_THREAD_ID:request.session||"lead-session"},stdin:"pipe",stdout:"pipe",stderr:"pipe"});
          child.stdin.write(request.input||"");child.stdin.end();
          const [stdout,stderr,code]=await Promise.all([new Response(child.stdout).text(),new Response(child.stderr).text(),child.exited]);
          const file=${JSON.stringify(replyFile)};writeFileSync(file+".tmp",JSON.stringify({nonce:request.nonce,code,stdout,stderr}));renameSync(file+".tmp",file);
        });
      }
    });
    setInterval(()=>{},1000);
  `,
  )
  writeLaunch(home, run.id, {
    argv: [program, "--no-daemon"],
    cwd: repo.repo,
    env: { ...repo.env, QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
  })
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  let nonce = 0
  await bindingProof(async () => {
    await startHost(home, run.id, [BINARY, "agent-host", "--run", run.id])
    await until(() => readHost(home, run.id)?.status === "running")
    connection = await connectHost(home, run.id)
    let attached = false
    connection.onFrame((frame) => {
      if (frame.type === "replay-end") attached = true
    })
    connection.send({ type: "attach", generation: 1 })
    await until(() => attached)
    async function command(args: string[], input = "", session = "lead-session") {
      const next = ++nonce
      connection?.send({
        type: "input",
        data: new TextEncoder().encode(
          `${JSON.stringify({ nonce: next, args, input, session })}\n`,
        ),
      })
      await until(
        () => existsSync(replyFile) && JSON.parse(readFileSync(replyFile, "utf8")).nonce === next,
      )
      return JSON.parse(readFileSync(replyFile, "utf8")) as {
        code: number
        stdout: string
        stderr: string
      }
    }
    const payload = (event: string, fields: Record<string, unknown> = {}) =>
      JSON.stringify({
        session_id: "lead-session",
        cwd: repo.repo,
        hook_event_name: event,
        ...fields,
      })
    expect(
      (await command(["hook", "live"], payload("SessionStart", { source: "startup" }))).code,
    ).toBe(0)
    expect(requiredRun(home, run.id).nativeSession).toBe("lead-session")
    expect(
      (
        await command(
          ["hook", "prompt"],
          payload("UserPromptSubmit", { prompt: "continue", turn_id: "first" }),
        )
      ).code,
    ).toBe(0)
    expect(requiredRun(home, run.id).firstPromptAt).toBeDefined()
    expect(
      (
        await command(
          ["hook", "live"],
          payload("PermissionRequest", { permission_mode: "on-request", turn_id: "first" }),
        )
      ).code,
    ).toBe(0)
    const waiting = requiredRun(home, run.id)
    expect(waiting.waitSince).toBeDefined()
    expect(runAttention(waiting, Date.parse(waiting.waitSince ?? "") + 2999)).toBe("clear")
    expect(runAttention(waiting, Date.parse(waiting.waitSince ?? "") + 3000)).toBe("waiting")
    await command(["hook", "live"], payload("PreToolUse", { turn_id: "first" }))
    expect(requiredRun(home, run.id).waitSince).toBeUndefined()
    await command(["hook", "stop"], payload("Stop", { turn_id: "first" }))
    expect(acceptedTurnBoundary(requiredRun(home, run.id))).toBe(true)
    const helper = await command(
      ["task", "start", "--json", "helper cannot create", "--title", "Helper"],
      "",
      "helper-session",
    )
    expect(helper.code).not.toBe(0)
    expect(requiredRun(home, run.id).task).toBeUndefined()
    expect(acceptedTurnBoundary(requiredRun(home, run.id))).toBe(false)
    const next = await command(["task", "start", "--json", "compiled binding", "--title", "Bound"])
    if (next.code !== 0)
      throw new Error(`compiled task start refused: ${next.stderr} ${next.stdout}`)
    expect(requiredRun(home, run.id).task).toBeDefined()
    expect(requiredRun(home, run.id).taskRuntimeDir).toStartWith(home)
    expect(
      requiredRun(home, run.id).runEvents?.some((event) => event.caller.ownerHash !== undefined),
    ).toBe(false)
    const shown = await command([
      "question",
      "show",
      JSON.stringify({
        id: "pending",
        question: "Which fixture?",
        choices: ["One", "Two"],
        recommended: 0,
        grade: 1,
        why: "Choose the fixture.",
      }),
    ])
    if (shown.code !== 0)
      throw new Error(`compiled question refused: ${shown.stderr} ${shown.stdout}`)
    const ctx = realCtx({ env: repo.env, cwd: repo.repo })
    const ref = await resolveRepo(ctx)
    const bound = requiredRun(home, run.id).task?.split("~").at(-1)
    const task = ref.ok && bound ? await loadTask(ctx, ref.data, bound) : null
    if (!task) throw new Error("Compiled planning task missing")
    const pending = await openQuestion(ctx, task)
    expect(pending?.id).toBe("pending")
    const stopped = await command(["hook", "stop"], payload("Stop", { turn_id: "first" }))
    expect(stopped.code).toBe(0)
    expect(stopped.stdout).not.toContain('"decision":"block"')
    expect(acceptedTurnBoundary(requiredRun(home, run.id))).toBe(true)
    expect(await openQuestion(ctx, task)).toEqual(pending)
  }, [
    async () => {
      if (readRun(home, run.id)?.host)
        await stopFixtureHost(home, run.id, run.generation, connection)
    },
    () => connection?.close(),
    async () => {
      if (readRun(home, run.id)?.host) await finishedHost(home, run.id)
    },
    () => removeFinishedFixture(repo, home, run.id),
  ])
})

test("compiled other-agent host reports OSC and BEL attention and clears on real input", async () => {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "other",
    cwd: repo.repo,
    purpose: { kind: "new-task", request: "attention" },
    idempotencyKey: "other-attention",
  })
  const program = fakeExecutable(
    repo.root,
    "attention-agent",
    `process.stdin.setRawMode(true);process.stdout.write("\\x1b]777;notify;Fixture;Answer here\\x07");
let pending="", answers=0;
process.stdin.on("data",bytes=>{
  pending+=bytes.toString();
  for(let end;(end=pending.indexOf("\\n"))>=0;){
    const command=pending.slice(0,end);pending=pending.slice(end+1);
    process.stdout.write(command==="osc9"?"\\x1b]9;Answer here\\x1b\\\\":command==="bel"?"\\x07":command==="answer"?"accepted answer "+(++answers)+"\\r\\n":"unexpected command\\r\\n");
  }
});setInterval(()=>{},1000);`,
  )
  writeLaunch(home, run.id, {
    argv: [program],
    cwd: repo.repo,
    env: { ...repo.env, QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
  })
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  await bindingProof(async () => {
    await startHost(home, run.id, [BINARY, "agent-host", "--run", run.id])
    await until(() => requiredRun(home, run.id).attention === "attention")
    await until(() => readHost(home, run.id)?.status === "running")
    expect(runAttention(requiredRun(home, run.id))).toBe("attention")
    expect(requiredRun(home, run.id).waitSince).toBeUndefined()
    connection = await connectHost(home, run.id)
    const seen: string[] = []
    let output = ""
    let attached = false
    connection.onFrame((frame) => {
      if (frame.type === "attention") seen.push(frame.kind)
      if (frame.type === "output") output += new TextDecoder().decode(frame.data)
      if (frame.type === "replay-end") attached = true
    })
    connection.send({ type: "attach", generation: 1 })
    await until(() => attached)
    connection.send({ type: "input", data: new TextEncoder().encode("answer\n") })
    await until(
      () =>
        requiredRun(home, run.id).attention === "clear" &&
        seen.includes("clear") &&
        output.includes("accepted answer 1"),
    )
    expect(runAttention(requiredRun(home, run.id))).toBe("clear")
    for (const [index, signal] of ["osc9", "bel"].entries()) {
      const notices = seen.filter((value) => value === "attention").length
      connection.send({ type: "input", data: new TextEncoder().encode(signal.slice(0, 1)) })
      connection.send({ type: "input", data: new TextEncoder().encode(`${signal.slice(1)}\n`) })
      await until(
        () =>
          requiredRun(home, run.id).attention === "attention" &&
          seen.filter((value) => value === "attention").length > notices,
      )
      expect(requiredRun(home, run.id).waitSince).toBeUndefined()
      const clears = seen.filter((value) => value === "clear").length
      connection.send({ type: "input", data: new TextEncoder().encode("answer\n") })
      await until(
        () =>
          requiredRun(home, run.id).attention === "clear" &&
          seen.filter((value) => value === "clear").length > clears &&
          output.includes(`accepted answer ${index + 2}`),
      )
    }
    expect(output).not.toContain("unexpected command")
  }, [
    async () => {
      if (readRun(home, run.id)?.host)
        await stopFixtureHost(home, run.id, run.generation, connection)
    },
    () => connection?.close(),
    async () => {
      if (readRun(home, run.id)?.host) await finishedHost(home, run.id)
    },
    () => removeFinishedFixture(repo, home, run.id),
  ])
})

test("compiled fixture finalizes its exact owned host after a failure before connection", async () => {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "other",
    cwd: repo.repo,
    purpose: { kind: "new-task", request: "connection failure cleanup" },
    idempotencyKey: "connection-failure-cleanup",
  })
  writeLaunch(home, run.id, {
    argv: [fakeExecutable(repo.root, "unconnected-agent", "setInterval(()=>{},1000)")],
    cwd: repo.repo,
    env: repo.env,
    cols: 80,
    rows: 24,
    colors: { fg: 0, bg: 0xffffff, cursor: 0 },
  })
  const primary = new Error("injected connection setup failure")
  const evidence: {
    owned?: NonNullable<ReturnType<typeof processIdentity>>
    lead?: NonNullable<ReturnType<typeof processIdentity>>
    socket?: string
  } = {}
  let failure: unknown
  try {
    await bindingProof(async () => {
      await startHost(home, run.id, [BINARY, "agent-host", "--run", run.id])
      await until(() => readHost(home, run.id)?.status === "running")
      evidence.owned = requiredRun(home, run.id).host
      evidence.lead = readHost(home, run.id)?.lead
      evidence.socket = readHost(home, run.id)?.socket
      const host = readHost(home, run.id)
      if (!host) throw new Error("missing unconnected fixture host")
      writeHost(home, run.id, { ...host, generation: run.generation + 1 })
      try {
        await expect(stopFixtureHost(home, run.id, run.generation)).rejects.toThrow("tuple changed")
        if (!evidence.owned) throw new Error("missing original host ownership")
        expect(identityState(evidence.owned)).toBe("live")
      } finally {
        writeHost(home, run.id, host)
      }
      throw primary
    }, [
      () => stopFixtureHost(home, run.id, run.generation),
      () => finishedHost(home, run.id),
      () => removeFinishedFixture(repo, home, run.id),
    ])
  } catch (cause) {
    failure = cause
  }
  expect(failure).toBe(primary)
  expect(preciseStart(evidence.owned)).toBeTruthy()
  expect(preciseStart(evidence.lead)).toBeTruthy()
  if (!evidence.owned || !evidence.lead || !evidence.socket)
    throw new Error("missing unconnected fixture ownership evidence")
  expect(identityState(evidence.owned)).toBe("dead")
  expect(identityState(evidence.lead)).toBe("dead")
  expect(existsSync(evidence.socket)).toBe(false)
  expect(existsSync(join(home, "runs", run.id, "token"))).toBe(false)
  expect(existsSync(repo.root)).toBe(false)
})

test("compiled binding preserves body and teardown failures while finalizing the owned host", async () => {
  const repo = await tmpRepo()
  const home = repo.env.QUALITYLAYER_HOME as string
  const run = createRun(home, {
    agent: "other",
    cwd: repo.repo,
    purpose: { kind: "new-task", request: "injected binding failures" },
    idempotencyKey: "binding-error-preservation",
  })
  const program = fakeExecutable(repo.root, "error-agent", "setInterval(()=>{},1000)")
  writeLaunch(home, run.id, {
    argv: [program],
    cwd: repo.repo,
    env: { ...repo.env, QUALITYLAYER_RUN: run.id },
    cols: 80,
    rows: 24,
    colors: { fg: 0xffffff, bg: 0, cursor: 0xffffff },
  })
  const primary = new Error("injected binding body failure")
  const teardown = new Error("injected Stop assertion failure")
  let connection: Awaited<ReturnType<typeof connectHost>> | undefined
  const evidence: { owned?: NonNullable<ReturnType<typeof processIdentity>>; socket?: string } = {}
  let finalized = false
  let failure: unknown
  try {
    await bindingProof(async () => {
      await startHost(home, run.id, [BINARY, "agent-host", "--run", run.id])
      await until(() => readHost(home, run.id)?.status === "running")
      evidence.owned = requiredRun(home, run.id).host
      evidence.socket = readHost(home, run.id)?.socket
      connection = await connectHost(home, run.id)
      throw primary
    }, [
      async () => {
        if (!connection) throw new Error("injected fixture never connected")
        connection.send({ type: "control", generation: 1, action: "stop" })
        await until(() => requiredRun(home, run.id).status === "stopped", 12000)
        expect(requiredRun(home, run.id).cleanup?.complete).toBe(true)
        throw teardown
      },
      () => connection?.close(),
      async () => {
        await finishedHost(home, run.id)
        finalized = true
      },
      () => removeFinishedFixture(repo, home, run.id),
    ])
  } catch (error) {
    failure = error
  }
  expect(failure).toBeInstanceOf(AggregateError)
  const aggregate = failure as AggregateError
  expect(aggregate.errors).toEqual([primary, teardown])
  expect(aggregate.message).toContain(primary.message)
  expect(aggregate.message).toContain(teardown.message)
  expect(finalized).toBe(true)
  expect(preciseStart(evidence.owned)).toBeDefined()
  if (!evidence.owned || !evidence.socket)
    throw new Error("injected fixture has no precise host evidence")
  expect(identityState(evidence.owned)).toBe("dead")
  expect(existsSync(evidence.socket)).toBe(false)
  expect(existsSync(join(home, "runs", run.id, "token"))).toBe(false)
  expect(existsSync(repo.root)).toBe(false)
})

test("explicit interruption clears a native permission wait without accepting a turn", async () => {
  const { repo, run, ctx } = await fixture()
  try {
    await recordRunHook(ctx, { session_id: "lead-session" }, "UserPromptSubmit")
    await recordRunHook(ctx, { session_id: "lead-session" }, "PermissionRequest")
    const waiting = requiredRun(ctx.home, run.id).waitSince
    expect(waiting).toBeTruthy()
    invalidateRunBoundary(ctx, run.id, run.generation)
    expect(requiredRun(ctx.home, run.id).waitSince).toBe(waiting)
    const sequence = requiredRun(ctx.home, run.id).eventSequence
    invalidateRunBoundary(ctx, run.id, run.generation, true)
    expect(requiredRun(ctx.home, run.id).waitSince).toBeUndefined()
    expect(requiredRun(ctx.home, run.id).eventSequence).toBe(sequence)
    expect(acceptedTurnBoundary(requiredRun(ctx.home, run.id))).toBe(false)
    expect(requiredRun(ctx.home, run.id).runEvents?.at(-1)?.event).toBe("TerminalInput")
  } finally {
    repo.cleanup()
  }
})

test("an App Chat's hooks reach it after its first next: a finished turn is the person's", async () => {
  const f = await fixture()
  const { ctx } = f
  try {
    const repo = await resolveRepo(ctx)
    if (!repo.ok) throw new Error(repo.error.message)
    // As the App starts it: the Chat exists, its session.json names no session, the run knows the id.
    const chat = await createTask(ctx, repo.data, "How is a dash counted?", { type: "chat" })
    const server = realCtx({ cwd: f.repo.repo, env: f.repo.env })
    await touchSession(server, chat, "codex")
    endOwnedLead(ctx.home, f.run.id)
    updateRun(ctx.home, f.run.id, 1, { status: "stopped", lead: undefined })
    await releaseRunLeases(ctx, f.run.id, 1)
    const run = createRun(ctx.home, {
      agent: "codex",
      cwd: f.repo.repo,
      idempotencyKey: "app-chat",
      purpose: { kind: "task", task: `${repo.data.id}~${chat.slug}`, phase: "planning" },
      nativeSession: "chat-session",
    })
    updateRun(ctx.home, run.id, 1, { ...ownedLead(ctx.home, run), status: "running" })
    const lead = realCtx({
      cwd: f.repo.repo,
      env: { ...f.repo.env, QUALITYLAYER_RUN: run.id, CODEX_THREAD_ID: "chat-session" },
    })
    const hook = async (event: string) => {
      const payload = { session_id: "chat-session", turn_id: "t1", cwd: f.repo.repo }
      // In the order `qualitylayer hook live` runs them.
      const row = await recordRunHook(lead, { ...payload, hook_event_name: event }, event)
      await recordHook(lead, { ...payload, hook_event_name: event }, event, () => process.pid, true)
      if (event === "Stop") await settleRunStop(lead, row, false)
    }
    await hook("UserPromptSubmit")
    expect((await readLive(ctx, chat))?.end ?? null).toBeNull()
    const said = await nextCmd(forTask(lead, chat.slug), [])
    expect(said.ok).toBe(true)
    await hook("Stop")
    expect(boundSlug(ctx, repo.data.id, keyOf("chat-session"))).toBe(chat.slug)
    expect((await readLive(ctx, chat))?.end?.kind).toBe("turn-end")
    // The next message takes the turn back.
    await hook("UserPromptSubmit")
    expect((await readLive(ctx, chat))?.end ?? null).toBeNull()
  } finally {
    f.repo.cleanup()
  }
})

test("a resumed Chat or review is told to continue as what it is, never as a Plan", () => {
  expect(resumeStage({ stage: "chat", type: "chat" }, "chat", true)).toBe("chat")
  expect(resumeStage({ stage: "chat", type: "review" }, "chat", true)).toBe("review")
  expect(resumeStage({ stage: "implement", type: "feature" }, "implement", true)).toBe("plan")
  expect(resumeStage({ stage: "implement", type: "feature" }, "implement", false)).toBe("implement")
  expect(resumeStage({ stage: "plan", type: "feature" }, "factory-stage", true)).toBe(
    "factory-stage",
  )
})
