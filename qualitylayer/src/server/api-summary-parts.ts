import { join } from "node:path"
import { implementLogPath } from "../core/docs/build-log.ts"
import { parseOutline, progress } from "../core/docs/outline.ts"
import { cardsPath } from "../core/docs/outline-files.ts"
import { ownStageActive } from "../core/factory-runtime/stage-hold.ts"
import { readDecided } from "../core/gate/decided.ts"
import { planEdit } from "../core/gate/edit-told.ts"
import type { GateFile } from "../core/gate/gate.ts"
import { reviewTargets } from "../core/gate/revision.ts"
import { activity } from "../core/helpers.ts"
import { readBuildLead } from "../core/next/build-lead.ts"
import { REVIEW_RECORD } from "../core/review/review-only.ts"
import { readClosedPass } from "../core/ship/closing-record.ts"
import { approvalsOf } from "../core/task/sides.ts"
import { isTerminal, readmePath, readSession, type Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { ResolvedFactoryRun } from "../factory-contracts.ts"
import {
  buildRunLive,
  freshHandoverPending,
  liveReport,
  planGateLock,
  planGateWritten,
} from "./api-summary-helpers.ts"
import { closedHow } from "./api-summary-ship.ts"
import type { Project, TaskSummary } from "./api-types.ts"
import { cachedDoc, cachedFrontmatter, docCache } from "./doc-cache.ts"

export async function summariseChatTask(
  ctx: Ctx,
  project: Project,
  task: Task,
  archive: { archived: boolean; archivedAt?: number },
): Promise<TaskSummary> {
  const readme = await cachedFrontmatter(ctx, task)
  return {
    id: `${project.id}~${task.slug}`,
    project: project.id,
    projectName: project.name,
    slug: task.slug,
    title: task.title,
    request: typeof readme.request === "string" ? readme.request : task.title,
    type: task.type,
    files: [],
    verifyMode: null,
    answers: task.answers,
    approvals: approvalsOf(task),
    overrides: [],
    stage: task.stage,
    iterations: 0,
    created: task.created,
    dir: task.dir,
    gate: null,
    session: await readSession(ctx, task),
    checkout: task.repoRoot,
    progress: null,
    helpers: await activity(ctx, task),
    ...archive,
    branch: task.branch ?? null,
    action: null,
    waitingSince: null,
    closing: null,
    openItems: 0,
    needs: [],
    ...(task.type === "review" && (await ctx.fs.exists(join(task.dir, REVIEW_RECORD)))
      ? { reviewReady: true as const }
      : {}),
    ...(isTerminal(task.stage) ? {} : { live: await liveReport(ctx, task) }),
  }
}

export async function buildReviewGateSummary(
  ctx: Ctx,
  task: Task,
  gateFile: GateFile | null,
): Promise<TaskSummary["gate"]> {
  if (gateFile === null) return null
  const reviewInputUnknown =
    gateFile.planReviewCoverage === "unknown" ||
    (gateFile.planReviewCoverage === undefined && gateFile.reviewed !== undefined)
  const edited = await planEdit(ctx, task, gateFile)
  return {
    id: gateFile.id,
    revision: gateFile.revision,
    targets: reviewTargets(gateFile.target, task),
    target: gateFile.target,
    opened: gateFile.opened,
    decision: gateFile.decision,
    settled: gateFile.settled === true,
    ...(gateFile.decided !== undefined ? { decided: gateFile.decided } : {}),
    ...(gateFile.by !== undefined ? { by: gateFile.by } : {}),
    ...(gateFile.asked !== undefined ? { asked: gateFile.asked } : {}),
    ...(gateFile.outside !== undefined
      ? {
          outside: {
            via: gateFile.outside.via,
            url: gateFile.outside.url,
            login: gateFile.outside.login,
          },
        }
      : {}),
    ...(gateFile.approvedOn !== undefined ? { approvedOn: gateFile.approvedOn } : {}),
    ...(gateFile.approvedDuring !== undefined ? { approvedDuring: gateFile.approvedDuring } : {}),
    ...(await planGateLock(ctx, task, gateFile)),
    ...(await planGateWritten(ctx, task, gateFile)),
    ...(edited === null ? {} : { edited }),
    ...(gateFile.planReviewCoverage === "earlier" ? { reviewedBefore: true as const } : {}),
    ...(reviewInputUnknown ? { reviewInputUnknown: true as const } : {}),
    round:
      (await readDecided(ctx, task)).filter(
        (d) => d.target === gateFile.target && d.decision === "changes",
      ).length + 1,
  }
}

export async function resolveTaskAction(
  ctx: Ctx,
  project: Project,
  task: Task,
  reviewGate: TaskSummary["gate"],
  factoryRun: ResolvedFactoryRun | null = null,
): Promise<{ pending: boolean; action: TaskSummary["action"] }> {
  const pending = reviewGate !== null && reviewGate.decision === "pending" && !reviewGate.settled
  // A factory's own stage (Reproduce, a triage) holds the task: no approved Plan waits for its build.
  if (ownStageActive(factoryRun)) return { pending, action: null }
  if (pending) {
    return {
      pending,
      action: reviewGate.target === "final" ? "final" : reviewGate.locked ? null : "review",
    }
  }
  const taskKey = `${project.id}~${task.slug}`
  const isApprovedPlanGate =
    reviewGate !== null && reviewGate.target !== "final" && reviewGate.decision === "approved"
  if (task.stage !== "implement" && !(task.stage === "plan" && isApprovedPlanGate)) {
    return { pending, action: null }
  }
  if (buildRunLive(ctx, taskKey) || freshHandoverPending(ctx, taskKey)) {
    return { pending, action: null }
  }
  const started =
    (await ctx.fs.exists(implementLogPath(task))) || (await readBuildLead(ctx, task)) !== null
  return { pending, action: started ? null : "implement" }
}

export async function buildClosingSummary(ctx: Ctx, task: Task): Promise<TaskSummary["closing"]> {
  if (!isTerminal(task.stage)) return null
  const fm = (await cachedDoc(ctx, readmePath(task)))?.frontmatter ?? {}
  const closing: NonNullable<TaskSummary["closing"]> = {
    shipped: fm.shipped != null ? String(fm.shipped) : null,
    slices: typeof fm.slices === "number" ? fm.slices : 0,
    firstPass: task.iterations <= 1,
    touched: Array.isArray(fm.touched) ? fm.touched.map(String) : [],
    how: await closedHow(ctx, task),
  }
  const pass = task.stage === "shipped" ? await readClosedPass(ctx, task) : null
  if (pass !== null) closing.pass = pass
  return closing
}

export async function readOutlineProgress(ctx: Ctx, task: Task): Promise<TaskSummary["progress"]> {
  const outline = await docCache.read(ctx, cardsPath(task.dir), "cards", parseOutline)
  if (outline === null) return null
  const { total, checked } = progress(outline)
  return { total, checked, slices: outline.slices.length }
}
