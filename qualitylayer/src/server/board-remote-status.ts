import { linkedTask, workflowState } from "../core/board/progress.ts"
import { headSha } from "../core/git/repo.ts"
import { resolveRepo } from "../core/paths.ts"
import { landingState } from "../core/ship/landing.ts"
import { readPullRequestRecord } from "../core/ship/pr-record.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import { registeredProjects } from "./api-projects.ts"
import type { RemoteStatusData } from "./board-remote.ts"
import { ctxAt } from "./board-remote-dispatch.ts"
import { json } from "./http-result.ts"
import { readArtifactBody } from "./request-body.ts"

function parseTaskRef(value: unknown) {
  const taskRef = typeof value === "string" ? value.trim() : ""
  const [repoId, slug, ...extra] = taskRef.split("~")
  if (!repoId || !slug || extra.length > 0 || !/^[a-zA-Z0-9_-]+$/.test(slug)) return null
  return { taskRef, repoId }
}

async function findTask(ctx: Ctx, taskRef: string, repoId: string) {
  const project = (await registeredProjects(ctx)).find((p) => p.id === repoId)
  for (const root of project?.paths ?? []) {
    const resolved = await resolveRepo(ctxAt(ctx, root))
    if (!resolved.ok || resolved.data.id !== repoId) continue
    const task = await linkedTask(ctx, resolved.data, taskRef)
    if (task) return task
  }
  return null
}

type FoundTask = NonNullable<Awaited<ReturnType<typeof findTask>>>

async function landingFacts(ctx: Ctx, task: FoundTask) {
  let landing = await landingState(ctx, task)
  if (landing?.state !== "landed") {
    // Refresh origin refs so squash/merge landings pushed from elsewhere are detected.
    const hasOrigin = await ctx.git.run(task.repoRoot, ["remote", "get-url", "origin"])
    if (hasOrigin.code === 0 && hasOrigin.stdout.trim().length > 0) {
      await ctx.git.run(task.repoRoot, ["fetch", "origin", "--quiet"]).catch(() => {})
      landing = await landingState(ctx, task)
    }
  }
  // A squashed branch is on no base: the commit its pull request became is.
  const merged = (await readPullRequestRecord(ctx, task))?.mergeCommit
  const shippedCommit =
    merged ??
    landing?.tip ??
    landing?.approvedHead ??
    (await headSha(ctx, task.repoRoot)) ??
    undefined
  return { landed: landing?.state === "landed", shippedCommit }
}

async function remoteTaskStatus(ctx: Ctx, taskRef: string, task: FoundTask) {
  const info = await workflowState(ctx, task)
  const { landed, shippedCommit } =
    task.stage === "shipped"
      ? await landingFacts(ctx, task)
      : { landed: false, shippedCommit: undefined }
  const data: RemoteStatusData = {
    missing: false,
    task: taskRef,
    stage: info.stage,
    state: info.state,
    status: info.status,
    ...(info.shipped ? { shipped: info.shipped } : {}),
    ...(info.shippedAt !== undefined ? { shippedAt: info.shippedAt } : {}),
    landed,
    ...(shippedCommit ? { shippedCommit } : {}),
  }
  return data
}

export async function handleStatusPost(ctx: Ctx, request: Request): Promise<Response> {
  try {
    const bytes = await readArtifactBody(request, 16 * 1024)
    const raw = JSON.parse(new TextDecoder().decode(bytes)) as { task?: unknown }
    const ref = parseTaskRef(raw.task)
    if (!ref) return json(err({ code: "bad_args", message: "Provide a valid task reference." }))
    const foundTask = await findTask(ctx, ref.taskRef, ref.repoId)
    if (!foundTask) {
      const missing: RemoteStatusData = { missing: true, task: ref.taskRef, landed: false }
      return json(ok(missing))
    }
    return json(ok(await remoteTaskStatus(ctx, ref.taskRef, foundTask)))
  } catch (cause) {
    return json(
      err({
        code: "bad_args",
        message: cause instanceof Error ? cause.message : "Could not read remote task status.",
      }),
    )
  }
}
