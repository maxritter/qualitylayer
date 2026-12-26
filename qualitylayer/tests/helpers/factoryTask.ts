// A task of any factory in a real repository, moved from stage to stage the way its agent and the person
// move it, without the checks and reviews that are tested elsewhere.

import { realpathSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { nextCmd } from "../../src/cli/commands/next.ts"
import { startTaskCmd } from "../../src/cli/commands/task-start.ts"
import { readTaskFactoryRun } from "../../src/core/factory-runtime/pin-store.ts"
import { ensureFinalReview, readGate } from "../../src/core/gate/gate.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { advance } from "../../src/core/task/machine.ts"
import {
  appendEvent,
  loadTask,
  patchReadme,
  registerProject,
  type Task,
} from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import { postGate } from "../../src/server/api-gates.ts"
import { underItsAgent } from "./processesAbove.ts"
import { unwrap } from "./stopWorld.ts"

const roots: string[] = []
export async function cleanFactoryTasks() {
  for (const root of roots.splice(0)) await rm(root, { force: true, recursive: true })
}

type Reply = { message: string; mode?: string; moves: { command: string }[] }

/** A task of `factory` in a real repository, moved the way its agent and the person move it. */
export async function taskOf(factory: string, startArgs: string[] = []) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), "factory-review-changes-")))
  roots.push(root)
  const cwd = join(root, "repo")
  const env = {
    HOME: root,
    QUALITYLAYER_HOME: join(root, "home"),
    PATH: process.env.PATH,
    QUALITYLAYER_NO_COCKPIT: "1",
    QUALITYLAYER_NO_BROWSER: "1",
  }
  const ctx = underItsAgent(realCtx({ cwd, env }))
  await ctx.fs.mkdir(cwd)
  for (const args of [
    ["init", "-q"],
    ["config", "user.email", "t@example.invalid"],
    ["config", "user.name", "Tester"],
    ["commit", "-q", "--allow-empty", "-m", "init"],
  ])
    await ctx.git.run(cwd, args)
  const repo = unwrap(await resolveRepo(ctx))
  await registerProject(ctx, repo)
  const started = unwrap(
    await startTaskCmd(ctx, ["Last page", "--factory", factory, ...startArgs]),
  ) as {
    task: string
  }
  const id = `${repo.id}~${started.task}`
  const load = async (): Promise<Task> => {
    const task = await loadTask(ctx, repo, started.task)
    if (!task) throw new Error("No task")
    return task
  }
  const base = (await ctx.git.run(cwd, ["rev-parse", "HEAD"])).stdout.trim()
  await patchReadme(ctx, await load(), { base })
  const run = async (): Promise<ResolvedFactoryRun> => {
    const pinned = await readTaskFactoryRun(ctx, (await load()).runtimeDir)
    if (!pinned) throw new Error("No run")
    return pinned
  }
  /** A stage's end as the run hears it, without the checks and reviews that are tested elsewhere. */
  const passStage = async () => {
    const { revision, attempts, executingAttemptId } = await run()
    const { attemptId, surface, gates } = attempts.at(-1) ?? {}
    if (!attemptId || attemptId !== executingAttemptId) throw new Error("No stage")
    const fact =
      surface === "checks" ? "suite.passed" : surface === "reviews" ? "reviews.clear" : undefined
    const step = await advance(ctx, await load(), {
      expectedRevision: revision,
      inputId: `pass:${attemptId}`,
      event: { type: "stage.completed", attemptId, ...(fact ? { fact } : {}) },
    })
    if (!step.ok) throw new Error(step.message)
    const gate = gates?.find((each) => each.state === "pending")
    if (!gate) return
    const decided = await advance(ctx, await load(), {
      expectedRevision: step.run.revision,
      inputId: `approve:${attemptId}`,
      event: {
        type: "gate.decided",
        decision: "approved",
        decidedBy: "app",
        gateKey: {
          runId: step.run.runId,
          attemptId,
          gateId: gate.gateId,
          revisionDigest: gate.revisionDigest,
          candidateDigest: null,
        },
      },
    })
    if (!decided.ok) throw new Error(decided.message)
  }
  const toVerify = async () => {
    while ((await run()).attempts.at(-1)?.surface !== "verify") await passStage()
  }
  /** Every stage up to Verify, then the pass that turns it to the person. */
  const toReview = async () => {
    await toVerify()
    await appendEvent(ctx, await load(), { event: "verify_result", passed: true, iteration: 1 })
    const gate = await ensureFinalReview(ctx, await load())
    if (gate?.decision !== "pending") throw new Error("No open review")
    return gate
  }
  const decide = async (decision: "changes" | "approved", remark?: string) => {
    const gate = await readGate(ctx, await load())
    return unwrap(
      await postGate(ctx, id, {
        decision,
        gateId: gate?.id,
        revision: gate?.revision,
        ...(remark ? { remark } : {}),
      }),
    )
  }
  const next = async (as: Ctx = ctx) => unwrap(await nextCmd(as, [])) as Reply
  const walk = async () => (await run()).attempts.map(({ stageId }) => stageId)
  return { ctx, env, cwd, id, load, run, passStage, toVerify, toReview, decide, next, walk }
}
