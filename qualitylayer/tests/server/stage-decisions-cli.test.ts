// The person's decisions on a factory's own stages, passed on by the agent: `gate decide` at a stage's
// gate, `factory retry` for a stage out of fix rounds, `ship skip` at a publication.
import { afterEach, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { factoryCmd } from "../../src/cli/commands/factory.ts"
import { gateCmd } from "../../src/cli/commands/gate.ts"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { shipCmd } from "../../src/cli/commands/ship.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import type { ReducerInput } from "../../src/core/engine-client/contract.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { stageBlocked, stageGateHold } from "../../src/core/factory-runtime/stage-hold.ts"
import { readComments } from "../../src/core/gate/comments.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { stagePublication } from "../../src/core/ship/publish-text.ts"
import { bindSession } from "../../src/core/task/binding.ts"
import { advance } from "../../src/core/task/machine.ts"
import { loadTask, registerProject, type Task } from "../../src/core/task/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"
import { postBuildComment } from "../../src/server/api-comments.ts"
import { underItsAgent } from "../helpers/processesAbove.ts"

const roots: string[] = []
afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
})

function unwrap<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}
const refusal = (result: Result<unknown>) => (result.ok ? "" : result.error.message)

/** A task on `factory` in an agent's session whose own record holds what the person typed. */
async function session(factory: string) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "stage-decide-")))
  roots.push(root)
  const cwd = join(root, "shop")
  const id = "stage-decide-session"
  const ctx = underItsAgent(
    realCtx({
      cwd,
      env: {
        HOME: root,
        QUALITYLAYER_HOME: join(root, "home"),
        PATH: "/usr/bin:/bin",
        QUALITYLAYER_NO_COCKPIT: "1",
        QUALITYLAYER_NO_BROWSER: "1",
        CLAUDECODE: "1",
        CLAUDE_CODE_SESSION_ID: id,
      },
    }),
  )
  await ctx.fs.mkdir(cwd)
  await ctx.fs.writeFile(join(cwd, "check.sh"), "grep -q fixed app.txt\n")
  await ctx.fs.writeFile(join(cwd, "app.txt"), "broken\n")
  const who = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"]
  for (const args of [
    ["init", "-q"],
    ["add", "-A"],
    [...who, "commit", "-qm", "init"],
  ])
    await ctx.git.run(cwd, args)
  const repo = unwrap(await resolveRepo(ctx))
  await registerProject(ctx, repo)
  const started = unwrap(await startTaskCmd(ctx, ["Clock is off", "--factory", factory])) as {
    task: string
  }
  const read = async (): Promise<Task> => {
    const task = await loadTask(ctx, repo, started.task)
    if (!task) throw new Error("No task")
    return task
  }
  const task = await read()
  await bindSession(ctx, task)
  const agents = join(task.dir, "agents", "01-plan.md")
  const plan = await ctx.fs.readFile(agents)
  await ctx.fs.writeFile(
    agents,
    plan.replace(/<!-- fill: on the same line[\s\S]*?-->/, "**Project checks:** `sh check.sh`"),
  )
  const run = async () => {
    const pinned = await readTaskFactoryRun(ctx, task.runtimeDir)
    if (!pinned) throw new Error("No run")
    return pinned
  }
  const transcript = join(root, ".claude/projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"))
  const said: string[] = []
  const types = async (words: string, when = Date.now()) => {
    said.push(
      JSON.stringify({
        type: "user",
        sessionId: id,
        timestamp: new Date(when).toISOString(),
        message: { role: "user", content: words },
      }),
    )
    await ctx.fs.mkdir(transcript)
    await ctx.fs.writeFile(join(transcript, `${id}.jsonl`), `${said.join("\n")}\n`)
  }
  const complete = async () =>
    factoryCmd(ctx, ["complete", "--attempt", (await run()).executingAttemptId ?? ""])
  const build = async () => {
    let now = await read()
    if (now.stage === "plan") now = unwrap(await advance(ctx, now, "gate_approved"))
    unwrap(await advance(ctx, now, "tasks_complete"))
  }
  return { ctx, cwd, read, run, types, complete, build }
}

test("a stage's gate takes the person's own words, and nothing else decides it", async () => {
  const f = await session("ql/bugfix")
  await f.types("approve", Date.now() - 60_000)
  unwrap(await f.complete())
  const waits = unwrap(await nextCmd(f.ctx, []))
  expect(waits.message).toContain("gate decide approve --asked")

  expect(refusal(await gateCmd(f.ctx, ["decide", "approve"]))).toContain("Only the person approves")
  // Typed before the gate opened, never typed, and words that approve nothing.
  for (const words of ["approve", "yes, approve it", "go with your recommendation"])
    expect((await gateCmd(f.ctx, ["decide", "approve", "--asked", words])).ok).toBe(false)
  expect((await gateCmd(f.ctx, ["decide", "changes", "Use the winter date."])).ok).toBe(false)
  expect((await gateCmd(f.ctx, ["decide", "changes"])).ok).toBe(false)
  expect((await gateCmd(f.ctx, ["decide", "maybe", "--asked", "approve"])).ok).toBe(false)
  expect(stageGateHold(await f.run())?.gate.state).toBe("pending")

  await f.types("Please use the winter date as well.")
  const back = unwrap(
    await gateCmd(f.ctx, [
      "decide",
      "changes",
      "Cover the winter date.",
      "--asked",
      "Please use the winter date as well.",
    ]),
  ) as { message: string }
  expect(back.message).toContain("Cover the winter date.")
  expect((await f.run()).executingStageId).toBe("reproduce")
  // This session recorded the words itself, so nothing wakes it.
  expect(await readPendingWakes(f.ctx, await f.read())).toEqual([])

  unwrap(await f.complete())
  await f.types("approve")
  const reply = unwrap(await gateCmd(f.ctx, ["decide", "approve", "--asked", "approve"])) as {
    message: string
  }
  expect(reply.message).toContain("Reproduce is approved.")
  const run = await f.run()
  expect(run.executingStageId).toBe("root-cause")
  expect(run.attempts.flatMap((a) => a.gates).find((g) => g.state === "approved")?.decidedBy).toBe(
    "cli",
  )
})

test("factory retry lets a stage out of fix rounds go on, only with the person's words", async () => {
  const f = await session("ql/hotfix")
  expect(refusal(await factoryCmd(f.ctx, ["retry", "--asked", "x"]))).toContain("No stage")
  const exhaust = async () => {
    for (let round = 0; round < 6; round++) {
      await f.build()
      await f.complete()
    }
    expect(stageBlocked(await f.run())).not.toBeNull()
  }
  await exhaust()
  expect(unwrap(await nextCmd(f.ctx, [])).message).toContain("factory retry --asked")
  for (const args of [["retry"], ["retry", "--asked", "never said"], ["retry", "--force"]])
    expect((await factoryCmd(f.ctx, args)).ok).toBe(false)
  expect(refusal(await gateCmd(f.ctx, ["decide", "approve"]))).toContain("used up its fix rounds")

  await f.types("Fix it once more, please.")
  const back = await factoryCmd(f.ctx, ["retry", "--back", "--asked", "fix it once more, please"])
  expect(back.ok, refusal(back)).toBe(true)
  expect((await f.run()).executingStageId).toBe("implement")

  await exhaust()
  await f.ctx.fs.writeFile(join(f.cwd, "app.txt"), "fixed\n")
  await f.types("run the checks again")
  const slug = (await f.read()).slug
  unwrap(await factoryCmd(f.ctx, ["retry", slug, "--asked", "run the checks again"]))
  expect((await f.run()).executingStageId).toBe("checks")
})

test("ship skip leaves a publication, only with the person's words", async () => {
  const f = await session("ql/hotfix")
  expect(refusal(await shipCmd(f.ctx, ["skip", "--asked", "x"]))).toContain("No publish step")
  await f.ctx.fs.writeFile(join(f.cwd, "app.txt"), "fixed\n")
  await f.build()
  unwrap(await f.complete())
  const input = async (event: ReducerInput) => {
    const res = await advance(f.ctx, await f.read(), event)
    if (!res.ok) throw new Error(JSON.stringify(res))
  }
  let run = await f.run()
  const attemptId = run.executingAttemptId ?? ""
  await input({
    expectedRevision: run.revision,
    inputId: "review",
    event: { type: "stage.completed", attemptId },
  })
  run = await f.run()
  const attempt = run.attempts.find((a) => a.attemptId === attemptId)
  const final = attempt?.gates.find((g) => g.kind === "approve")
  if (!attempt || !final) throw new Error("No final gate")
  await input({
    expectedRevision: run.revision,
    inputId: "final",
    event: {
      type: "gate.decided",
      decision: "approved",
      decidedBy: "app",
      gateKey: {
        runId: run.runId,
        attemptId,
        gateId: final.gateId,
        revisionDigest: final.revisionDigest,
        candidateDigest: attempt.candidate?.combinedDigest ?? null,
      },
    },
  })
  expect(stagePublication(await f.run())).toBe(true)
  expect(refusal(await shipCmd(f.ctx, ["skip"]))).toContain("Only the person")
  expect((await shipCmd(f.ctx, ["skip", "--asked", "no pull request"])).ok).toBe(false)
  await f.types("No pull request, keep it local.")
  expect((await shipCmd(f.ctx, ["skip", "--asked", "no pull request"])).ok).toBe(false)
  const left = await shipCmd(f.ctx, ["skip", "--asked", "No pull request, keep it local."])
  expect(left.ok, refusal(left)).toBe(true)
  run = await f.run()
  expect(stagePublication(run)).toBe(false)
  expect(run.attempts.flatMap((a) => a.gates).find((g) => g.kind === "publish")).toMatchObject({
    state: "declined",
    decidedBy: "cli",
  })
})

test("the person's chat decision carries the marks without another remark, also on a plain stage", async () => {
  const f = await session("ql/bugfix")
  unwrap(await f.complete())
  const task = await f.read()
  const id = `${task.repoId}~${task.slug}`
  const { comment } = unwrap(
    await postBuildComment(f.ctx, id, {
      kind: "diff",
      id: "clock.ts",
      line: 8,
      hold: true,
      remark: "Cover the winter date.",
    }),
  )
  const words = "Please make the changes I marked."
  expect((await gateCmd(f.ctx, ["decide", "changes", "--asked", words])).ok).toBe(false)
  expect((await readComments(f.ctx, task))[0]?.delivered).not.toBe(true)
  await f.types(words)
  const reply = unwrap(await gateCmd(f.ctx, ["decide", "changes", "--asked", words])) as {
    message: string
  }
  expect(reply.message).toContain(`${comment.id} (clock.ts:8): Cover the winter date.`)
  expect((await readComments(f.ctx, task))[0]?.delivered).toBe(true)
  expect(await readPendingWakes(f.ctx, task)).toEqual([])
})
