import { expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { enqueuePendingWake, readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { readRun, updateRun } from "../../src/core/run/registry.ts"
import { createTask, patchReadme } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { processRunTurnBoundary } from "../../src/server/plan-handover-drain.ts"
import { sendPlanWake } from "../../src/server/plan-wake.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"
import {
  recordingAgent,
  startWakeSession,
  stopWakeSession,
  typedText,
  until,
} from "../helpers/wakeSession.ts"

test("approval and turn-end delivery share one prompt on the live terminal", async () => {
  const repo = await tmpRepo()
  const ctx = realCtx({ env: repo.env, cwd: realpathSync(repo.repo) })
  let runId: string | undefined
  try {
    const ref = await resolveRepo(ctx)
    if (!ref.ok) throw new Error(ref.error.message)
    const task = await createTask(ctx, ref.data, "Continue the approved plan")
    await patchReadme(ctx, task, { stage: "implement" })
    const id = `${task.repoId}~${task.slug}`
    const typed = join(repo.root, "typed.txt")
    const session = await startWakeSession(repo, ctx, recordingAgent(repo.root, typed), {
      id,
      runtimeDir: task.runtimeDir,
    })
    runId = session.id
    const wake = await enqueuePendingWake(ctx, task, { kind: "gate-approved", target: "plan" })
    const run = updateRun(ctx.home, session.id, 1, {
      pendingHandover: { mode: "continue", task: id, requestedAt: new Date().toISOString() },
    })
    const drain = () =>
      processRunTurnBoundary(ctx, session.id, async () => {
        throw new Error("unexpected fresh build")
      })
    await Promise.all([drain(), sendPlanWake(ctx, task, run, wake, "server-inject:" + session.id)])
    await until(() => typedText(typed).includes("\r"))
    await drain()
    expect(typedText(typed).match(/qualitylayer build start/g)).toHaveLength(1)
    expect(await readPendingWakes(ctx, task)).toHaveLength(0)
    expect(readRun(ctx.home, session.id)?.pendingHandover).toBeUndefined()
  } finally {
    if (runId) await stopWakeSession(ctx, runId)
    repo.cleanup()
  }
})
