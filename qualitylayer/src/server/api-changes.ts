import { join } from "node:path"
import { readBuildRecord } from "../core/docs/build-log.ts"
import type { Changes } from "../core/git/changes.ts"
import type { VerifyRange } from "../core/git/verify-range.ts"
import {
  scopeWalkthrough,
  sliceFilesOf,
  workflowChangesView,
} from "../core/git/workflow-changes.ts"
import { forgetShown, rememberShown, shownPage } from "../core/git/workflow-recent.ts"
import { forgetWorkingPatches } from "../core/git/working-patch-cache.ts"
import { clearWorkingRecords } from "../core/git/working-records.ts"
import { pageState } from "../core/pages/state.ts"
import { reviewChangesOf } from "../core/review/detail.ts"
import type { ReviewFileSource, SourceRequest } from "../core/review/file-source.ts"
import { lineFindings } from "../core/review/findings.ts"
import { inPersonReview } from "../core/review/in-review.ts"
import { readWalkthrough, roundCommitsOf, type Walkthrough } from "../core/review/walkthrough.ts"
import { type PlanRevisionHistory, readPlanRevisions } from "../core/task/plan-revisions.ts"
import { type Task, taskDocPath } from "../core/task/store.ts"
import { readOutline } from "../core/task-flow.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-projects.ts"
import type { TaskChanges } from "./api-types.ts"
import { reviewedRange } from "./reviewed-range.ts"
import { namedRange, workflowProjection, workflowReviewSource } from "./workflow-review.ts"

const checkedChangeUnavailable = () =>
  err({ code: "bad_args", message: "The reviewed commit changed. Refresh Verify to read it." })

function measuredChanges(
  value: Changes | ReturnType<typeof workflowChangesView>,
): value is Changes {
  return value.files.every((file) => file.additions !== null && file.deletions !== null)
}

export async function buildBegan(ctx: Ctx, task: Task): Promise<number | undefined> {
  try {
    const marker = JSON.parse(await ctx.fs.readFile(join(task.runtimeDir, "handoff.json")))
    return typeof marker.shown === "number" ? marker.shown : undefined
  } catch {
    return undefined
  }
}

export async function taskChangedPaths(ctx: Ctx, task: Task): Promise<string[] | null> {
  const scoped = await workflowProjection(ctx, task, { metadata: true })
  return scoped.ok ? scoped.data.files.map((file) => file.path) : null
}

export async function taskChanges(
  ctx: Ctx,
  id: string,
  options: { withDiff?: boolean } = {},
): Promise<Result<TaskChanges>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const scoped = await workflowProjection(ctx, task, {
    metadata: options.withDiff === false,
    browse: true,
  })
  if (!scoped.ok) return scoped
  const diff = workflowChangesView(scoped.data)
  const canReview =
    !scoped.data.history &&
    (task.stage === "shipped" || (await inPersonReview(ctx, task))) &&
    measuredChanges(diff)
  return ok({
    ...diff,
    ...(canReview ? { review: await reviewChangesOf(ctx, task, diff) } : {}),
  })
}

async function roundDeltaDiff(
  ctx: Ctx,
  task: Task,
  path: string,
  since: string,
): Promise<Result<{ diff: string }>> {
  const record = await readBuildRecord(ctx, task)
  const commits = await roundCommitsOf(ctx, task, record.verification)
  if (!commits.some((entry) => entry.revision === since))
    return err({ code: "bad_args", message: "Unknown verification round revision." })
  const diff = await ctx.git.run(task.repoRoot, ["diff", "--unified=3", since, "--", path])
  return diff.code === 0
    ? ok({ diff: diff.stdout })
    : err({ code: "bad_args", message: "Could not read diff since that verification round." })
}

type FilePage = { diff: string; revision?: string; next?: string }

/** One page of a file's diff: the one the change list already read, or a fresh one. */
async function changedFilePage(
  ctx: Ctx,
  task: Task,
  page: { path: string; after?: string; revision?: string },
  range?: VerifyRange,
): Promise<Result<FilePage>> {
  const known = await shownPage(ctx, task, page)
  if (known) return ok(known)
  const scoped = await workflowProjection(ctx, task, {
    page,
    browse: true,
    untraced: true,
    ...(range ? { range } : {}),
  })
  if (!scoped.ok) return scoped
  return scoped.data.page === undefined
    ? err({ code: "bad_args", message: "This path is not part of this task’s change." })
    : ok(scoped.data.page)
}

export async function taskFileDiff(
  ctx: Ctx,
  id: string,
  path: string,
  continuation: { after?: string; revision?: string; checked?: string; since?: string } = {},
): Promise<Result<FilePage>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const { checked, since, ...pageRequest } = continuation
  if (since !== undefined && since !== "") return roundDeltaDiff(ctx, task, path, since)
  const review = checked ? await namedRange(ctx, task, checked) : null
  if (checked !== undefined && review === null) return checkedChangeUnavailable()
  return changedFilePage(ctx, review?.task ?? task, { path, ...pageRequest }, review?.range)
}

export async function taskPlanRevisions(
  ctx: Ctx,
  id: string,
): Promise<Result<PlanRevisionHistory>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const planPath = taskDocPath(task, "plan")
  const raw = (await ctx.fs.exists(planPath)) ? await ctx.fs.readFile(planPath) : ""
  return ok(await readPlanRevisions(ctx, task, raw))
}

export async function taskWalkthrough(
  ctx: Ctx,
  id: string,
  checked?: string,
): Promise<Result<Walkthrough>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const named = checked ? await namedRange(ctx, task, checked) : null
  if (checked !== undefined && named === null) return checkedChangeUnavailable()
  // The HTTP reader already has the authoritative inventory. Avoid building a
  // second walkthrough and diffing every path in the checkout to group files.
  const [scoped, state, outline] = await Promise.all([
    readShownChange(ctx, task, named),
    pageState(ctx, task, { includeWalkthrough: false }),
    readOutline(ctx, task),
  ])
  if (!scoped.ok) return scoped
  const { projection, range } = scoped.data
  const view = await readWalkthrough(ctx, task, {
    sources: state,
    ...(projection.history || projection.candidate
      ? { byTask: null }
      : { inventory: projection.files.filter((file) => !file.untraced) }),
  })
  const walk = scopeWalkthrough(view, projection, sliceFilesOf(outline))
  const paths = projection.files.map((file) => file.path)
  return ok({
    ...walk,
    ...(range && walk.changeScope
      ? { changeScope: { ...walk.changeScope, range: range.head } }
      : {}),
    findings: await lineFindings(ctx, task, paths),
  })
}

type NamedRange = NonNullable<Awaited<ReturnType<typeof namedRange>>>

/** The paths of the files the App's Code shows for the task; null where its change cannot be read. */
export async function codePaths(ctx: Ctx, task: Task): Promise<string[] | null> {
  const shown = await readShownChange(ctx, task, null)
  return shown.ok ? shown.data.projection.files.map(({ path }) => path) : null
}

/** The files the Code side shows: the commits asked for, the task's own change, or the reviewed one. */
async function readShownChange(ctx: Ctx, task: Task, named: NamedRange | null) {
  const read = async (from: Task, range?: VerifyRange) => {
    const scoped = await workflowProjection(ctx, from, {
      metadata: true,
      browse: true,
      untraced: true,
      ...(range ? { range } : {}),
    })
    if (!scoped.ok) return scoped
    rememberShown(ctx, from, scoped.data.files, scoped.data.parts)
    return ok({ projection: scoped.data, range: range ?? null })
  }
  if (named) return read(named.task, named.range)
  const own = await read(task)
  if (!own.ok || own.data.projection.files.length > 0) return own
  const reviewed = await reviewedRange(ctx, task)
  return reviewed ? read(task, reviewed) : own
}

export async function clearTaskChanges(ctx: Ctx, id: string): Promise<Result<{ cleared: true }>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  try {
    await clearWorkingRecords(ctx, found.data.task)
    forgetWorkingPatches(found.data.task)
    forgetShown(found.data.task)
    return ok({ cleared: true })
  } catch {
    return err({
      code: "bad_args",
      message: "Saved change history could not be cleared. Try again.",
    })
  }
}

export async function taskReviewFileSource(
  ctx: Ctx,
  id: string,
  request: SourceRequest,
  checked?: string,
): Promise<Result<ReviewFileSource>> {
  const git = ctx.git
  ctx = {
    ...ctx,
    git: { ...git, run: (cwd, args, options) => git.run(cwd, args, { ...options, fresh: true }) },
  }
  if (!request.path || !request.stamp || !["old", "new"].includes(request.side))
    return err({
      code: "bad_args",
      message: "Expected a file path, revision stamp and old or new side.",
    })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const task = found.data.task
  const review = checked ? await namedRange(ctx, task, checked) : null
  if (checked !== undefined && review === null) return checkedChangeUnavailable()
  return workflowReviewSource(ctx, review?.task ?? task, request, review?.range)
}
