import { readComments } from "../core/gate/comments.ts"
import { FINAL, readGate } from "../core/gate/gate.ts"
import { startAnotherReview } from "../core/review/another.ts"
import {
  disposeFinding,
  type LineFinding,
  lineFindings,
  readAnotherRuns,
} from "../core/review/findings.ts"
import { findingFileStamp, findingRequest, lineDraftsAfter } from "../core/review/line-drafts.ts"
import { pidAlive } from "../core/self.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { projectMemory } from "../memory-runtime.ts"
import { taskChangedPaths } from "./api-changes.ts"
import { putComments } from "./api-comments.ts"
import { locate } from "./api-projects.ts"
import { workflowProjection } from "./workflow-review.ts"

export async function postFinding(
  ctx: Ctx,
  id: string,
  findingId: string,
  body: { kind?: unknown; reason?: unknown },
): Promise<Result<{ findings: LineFinding[] }>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const kind = body.kind === "adopted" || body.kind === "dismissed" ? body.kind : null
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 2000) : ""
  if (kind === null || (kind === "dismissed" && reason === "")) {
    return err({
      code: "bad_args",
      message: 'expected { kind: "adopted" } or { kind: "dismissed", reason }',
    })
  }
  const files = (await taskChangedPaths(ctx, task)) ?? []
  const finding = (await lineFindings(ctx, task, files)).find((f) => f.id === findingId)
  if (finding === undefined) {
    return err({ code: "bad_args", message: `no finding "${findingId}" on the change` })
  }
  await disposeFinding(ctx, task, findingId, { kind, ...(kind === "dismissed" ? { reason } : {}) })
  if (kind === "dismissed") {
    const memory = await projectMemory(ctx, { id: task.repoId, root: task.repoRoot, commonDir: "" })
    try {
      await memory.store({
        project: task.repoId,
        title: `Not a problem: ${finding.what.slice(0, 80)}`,
        content: `${finding.by} raised on ${finding.file}:${finding.line}: ${finding.what}\nThe person reviewing it said this is not a problem: ${reason}`,
        files: [finding.file],
        task: task.slug,
        key: `finding:${findingId}`,
      })
    } finally {
      await memory.close()
    }
  }
  return ok({ findings: await lineFindings(ctx, task, files) })
}

/**
 * What the Review workspace does with a finding, for a command: while the final review waits, taking
 * one up also leaves the person's change request on its line; dismissing one keeps the reason.
 */
export async function settleFinding(
  ctx: Ctx,
  id: string,
  findingId: string,
  body: { kind: "adopted" } | { kind: "dismissed"; reason: string },
): Promise<Result<{ findings: LineFinding[] }>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const gate = await readGate(ctx, task)
  if (gate?.target !== FINAL || gate.decision !== "pending" || gate.settled === true)
    return err({
      code: "bad_args",
      message: "Findings are settled while the final review waits for the person.",
    })
  const requested =
    body.kind === "adopted" ? await requestFinding(ctx, id, task, findingId) : ok(null)
  return requested.ok ? postFinding(ctx, id, findingId, body) : requested
}

/** The person's change request on the finding's line, unless it was taken up before. */
async function requestFinding(
  ctx: Ctx,
  id: string,
  task: Task,
  findingId: string,
): Promise<Result<unknown>> {
  const scoped = await workflowProjection(ctx, task, { metadata: true, untraced: true })
  if (!scoped.ok) return scoped
  const { files } = scoped.data
  const finding = (
    await lineFindings(
      ctx,
      task,
      files.map((file) => file.path),
    )
  ).find((each) => each.id === findingId)
  if (finding === undefined)
    return err({ code: "bad_args", message: `no finding "${findingId}" on the change` })
  if (finding.disposition?.kind === "adopted") return ok(null)
  const stamp = findingFileStamp(files.find((file) => file.path === finding.file))
  const add = findingRequest(finding, stamp)
  const comments = lineDraftsAfter({ comments: await readComments(ctx, task) }, { add })
  return putComments(ctx, id, { doc: "final", comments })
}

/** The findings on the change and the reviewers asked from the workspace, for a command. */
export async function reviewFindingsOf(ctx: Ctx, task: Task) {
  return {
    findings: await lineFindings(ctx, task, (await taskChangedPaths(ctx, task)) ?? []),
    reviewers: (await readAnotherRuns(ctx, task)).map(({ findings, pid, ...run }) => ({
      ...run,
      // A reviewer whose process is gone will not answer any more.
      ...(run.state === "running" && pid !== undefined && !pidAlive(pid)
        ? { state: "failed" as const, reason: "stopped before it answered" }
        : {}),
      findings: findings.length,
    })),
  }
}

export async function postAnotherReview(ctx: Ctx, id: string, body: { file?: unknown }) {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const started = await startAnotherReview(
    ctx,
    found.data.task,
    typeof body.file === "string" && body.file !== "" ? body.file : null,
  )
  if ("error" in started) return err({ code: "bad_args", message: started.error })
  const { findings: _f, pid: _p, ...run } = started.run
  return ok({ run })
}
