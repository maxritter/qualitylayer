import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { addPending, isViewed, newApprovalId } from "../../src/core/conversation/approvals.ts"
import { resolveTaskAttention } from "../../src/core/interaction-shell/attention.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import type { RunRecord } from "../../src/core/run/contracts.ts"
import { enqueuePendingWake, readPendingWakes } from "../../src/core/run/pending-wake.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { appendRunHostLog } from "../../src/core/run/registry-host.ts"
import { runDir } from "../../src/core/run/registry-io.ts"
import { createTask, resolveTask } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { summarise } from "../../src/server/api-summary.ts"
import { summarizeRun } from "../../src/server/runs-summary.ts"
import { retryPendingWakes } from "../../src/server/task-wake-manual.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

const repos: TmpRepo[] = []
afterEach(() => {
  for (const r of repos.splice(0)) r.cleanup()
})

function makeRun(
  home: string,
  cwd: string,
  taskKey: string,
  extra: Partial<RunRecord> = {},
): RunRecord {
  const created = createRun(home, {
    agent: "claude-code",
    cwd,
    idempotencyKey: crypto.randomUUID(),
    purpose: { kind: "task", phase: "planning", task: taskKey },
    settings: {
      answers: "app",
      perm: "own",
      typeFrom: "keyPaired",
      onQuit: "keep",
      windowMode: "open",
    },
  })
  return updateRun(home, created.id, created.generation, {
    status: "running",
    task: taskKey,
    nativeSession: "session-terminal-1",
    ...extra,
  })
}

describe("App permission prompts and undelivered wake-up visibility (#287)", () => {
  test("summarizeRun includes pendingApproval when an approval is waiting on the run", async () => {
    const repo = await tmpRepo()
    repos.push(repo)
    const ctx = realCtx({ cwd: repo.repo, env: repo.env })
    const run = makeRun(ctx.home, repo.repo, "repo~demo")

    const id = newApprovalId()
    const createdAt = new Date().toISOString()
    await addPending(
      ctx,
      {
        id,
        agent: "claude-code",
        session: "session-terminal-1",
        tool: "shell",
        name: "Bash",
        target: "bun run scripts/capture.ts",
        canAllowSession: true,
        createdAt,
      },
      { pid: process.pid },
    )

    const summary = await summarizeRun(ctx, run, true, true)
    expect(summary.attention).toBe("waiting")
    expect(summary.pendingApproval).toMatchObject({
      id,
      tool: "shell",
      name: "Bash",
      target: "bun run scripts/capture.ts",
      canAllowSession: true,
    })
  })

  test("summarise exposes pendingWake and resolveTaskAttention returns undelivered-wake with Wake agent", async () => {
    const repo = await tmpRepo()
    repos.push(repo)
    const ctx = realCtx({ cwd: repo.repo, env: repo.env })
    const resolved = await resolveRepo(ctx)
    if (!resolved.ok) throw new Error(resolved.error.message)
    const repoRef = resolved.data
    const created = await createTask(ctx, repoRef, "Live screens P08")
    const task = await resolveTask(ctx, repoRef, created.slug)
    if (!task) throw new Error("missing task")
    const taskKey = `${task.repoId}~${task.slug}`
    makeRun(ctx.home, repo.repo, taskKey, {
      pendingHandover: {
        mode: "continue",
        task: taskKey,
        requestedAt: new Date(Date.now() - 30_000).toISOString(),
        error: "Plan approval delivery was not confirmed",
      },
    })
    await enqueuePendingWake(ctx, task, { kind: "gate-approved", target: "plan" })

    const summary = await summarise(
      ctx,
      { id: repoRef.id, name: "Proj", paths: [repo.repo], lastSeen: Date.now() },
      task,
    )
    expect(summary.pendingWake).toMatchObject({
      count: 1,
      trigger: "gate-approved",
      error: "Plan approval delivery was not confirmed",
    })

    const attention = resolveTaskAttention(summary, Date.now())
    expect(attention).toMatchObject({
      kind: "undelivered-wake",
      actionLabel: "Wake agent",
      target: { surface: "wake" },
      urgent: "danger",
      summary: "Plan approval delivery was not confirmed",
    })
  })

  test("one answer of a batch asks nobody to wake the agent while the person still answers the rest", () => {
    const at = Date.now()
    const waiting = (open: number, more?: true) =>
      resolveTaskAttention(
        {
          stage: "plan",
          action: "answer",
          created: at - 60_000,
          batch: {
            members: [{ id: "q1", answer: {} }, ...(open > 0 ? [{ id: "q2" }] : [])],
          },
          pendingWake: {
            count: 1,
            since: at - 30_000,
            trigger: "answers-ready",
            ...(more ? { more } : {}),
          },
        } as unknown as Parameters<typeof resolveTaskAttention>[0],
        at,
      )?.kind
    expect(waiting(1)).not.toBe("undelivered-wake")
    expect(waiting(0)).toBe("undelivered-wake")
    // Tell me more needs the agent while the question stays open.
    expect(waiting(1, true)).toBe("undelivered-wake")
  })

  test("retryPendingWakes returns external fallback when no managed run exists and host.log appends safely", async () => {
    const repo = await tmpRepo()
    repos.push(repo)
    const ctx = realCtx({ cwd: repo.repo, env: repo.env })
    const resolved = await resolveRepo(ctx)
    if (!resolved.ok) throw new Error(resolved.error.message)
    const repoRef = resolved.data
    const created = await createTask(ctx, repoRef, "External wake fallback")
    const task = await resolveTask(ctx, repoRef, created.slug)
    if (!task) throw new Error("missing task")

    await enqueuePendingWake(ctx, task, { kind: "gate-approved", target: "plan" })
    const outcome = await retryPendingWakes(ctx, task)
    expect(outcome.status).toBe("queued-for-external")
    expect(await readPendingWakes(ctx, task)).toHaveLength(1)

    const run = makeRun(ctx.home, repo.repo, `${task.repoId}~${task.slug}`)
    appendRunHostLog(ctx.home, run.id, "wake:manual kind=gate-approved via=server-manual-wake")
    const logPath = join(runDir(ctx.home, run.id), "host.log")
    expect(existsSync(logPath)).toBe(true)
    expect(readFileSync(logPath, "utf8")).toContain("wake:manual kind=gate-approved")
    expect(await isViewed(ctx, "claude-code", "session-terminal-1")).toBe(false)
  })
})
