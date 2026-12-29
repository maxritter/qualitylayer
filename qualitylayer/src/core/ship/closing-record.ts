// Shipping writes a closing record into the README frontmatter, so nothing of
// value stays outside the repository. After this the runtime folder for the
// task can be deleted.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { buildBase } from "../git/base.ts"
import { changes } from "../git/changes.ts"
import { currentBranch } from "../git/repo.ts"
import { writeStepFiles } from "../stop/step-files.ts"
import { appendEvent, patchReadme, type Task } from "../task/store.ts"
import {
  type ClosingPass,
  closingReadyPath,
  commitsAfter,
  descriptionPath,
  passOf,
} from "./closing-pass.ts"
import { type Approved, recordApproval } from "./landing.ts"
import { markUnknown } from "./landing-record.ts"
import { pullRequestBodyFile } from "./pr-body.ts"

export {
  type ClosedPass,
  type ClosingPass,
  closingReadyPath,
  judgedOn,
  readClosedPass,
} from "./closing-pass.ts"

export type ClosingRecord = {
  status: "verified" | "approved"
  shipped: string
  branch: string | null
  commits: string[]
  iterations: number
  touched: string[]
}

/** Collapse changed files to the folders a later reader would search for. */
export function touchedFrom(paths: string[]): string[] {
  const touched = new Set<string>()
  for (const path of paths) {
    if (path.startsWith("docs/plans/")) continue
    const parts = path.split("/")
    touched.add(parts.length <= 2 ? path : `${parts.slice(0, 2).join("/")}/`)
  }
  return [...touched].sort(byCode).slice(0, 12)
}

export function shipStatePath(task: Pick<Task, "runtimeDir">): string {
  return join(task.runtimeDir, "ship.json")
}

export async function publishClosingRecord(ctx: Ctx, task: Task): Promise<void> {
  if (await ctx.fs.exists(shipStatePath(task))) return
  const ready = JSON.parse(await ctx.fs.readFile(closingReadyPath(task))) as {
    closing: ClosingRecord
  }
  await ctx.fs.atomicWrite(
    shipStatePath(task),
    `${JSON.stringify({ slug: task.slug, shipped: ctx.clock.now(), announced: false, closing: ready.closing })}\n`,
  )
  await appendEvent(ctx, task, {
    event: "task_shipped",
    iterations: task.iterations,
  })
}

/** The task's result as text, from the records as they stand now; one written under 16.0 stays. */
export async function ensureDraftDescription(ctx: Ctx, task: Task): Promise<string> {
  await writeStepFiles(ctx, task)
  return ctx.fs.readFile(descriptionPath(task)).catch(() => "")
}

/** The landing record could not be written: the task stays landing, its approved head unknown. */
async function landingRecordFailed(ctx: Ctx, task: Task, cause: unknown): Promise<void> {
  // Instead of reading as a task from before the record existed.
  await markUnknown(ctx, task).catch(() => undefined)
  await appendEvent(ctx, task, {
    event: "landing_record_failed",
    reason: cause instanceof Error ? cause.message : String(cause),
  }).catch(() => undefined)
}

async function reuseExistingClosing(ctx: Ctx, task: Task): Promise<ClosingRecord | null> {
  if (!(await ctx.fs.exists(closingReadyPath(task)))) return null
  const previous = JSON.parse(await ctx.fs.readFile(closingReadyPath(task))) as {
    closing?: ClosingRecord
    pass?: ClosingPass
  }
  if (!previous.closing) return null
  // A close taken up again: the pull request's text may have been written in between.
  if (previous.pass?.stands === false) await pullRequestBodyFile(ctx, task, previous.pass)
  return previous.closing
}

export async function closeTask(
  ctx: Ctx,
  task: Task,
  options: {
    authority?: (candidate: string) => Promise<Result<true>>
    /** Whether the judge's pass covers the code being approved, read before the task moved on. */
    pass?: ClosingPass
    /** The same reading, taken again once the record is written; without it the task's own records are read. */
    passNow?: () => Promise<ClosingPass>
    /** What the person approved; without it, what is here at this write. */
    approved?: Approved
  } = {},
): Promise<Result<ClosingRecord>> {
  const existing = await reuseExistingClosing(ctx, task)
  if (existing !== null) return ok(existing)
  const authorized = await options.authority?.(task.repoRoot)
  if (authorized && !authorized.ok) return authorized
  const diff = await changes(ctx, task.repoRoot, await buildBase(ctx, task))

  // `verified` says the judge passed the code that is approved. An approval of code that moved since
  // closes the task all the same, as `approved`.
  let pass = options.pass ?? (await passOf(ctx, task))
  const record: ClosingRecord = {
    status: pass.stands ? "verified" : "approved",
    shipped: new Date(ctx.clock.now()).toISOString().slice(0, 10),
    branch: await currentBranch(ctx, task.repoRoot),
    commits: diff.commits.map((c) => c.sha),
    iterations: task.iterations,
    touched: touchedFrom(diff.files.map((f) => f.path)),
  }
  await patchReadme(ctx, task, { ...record, gate: null })

  await ctx.fs.mkdir(task.runtimeDir)
  await writeStepFiles(ctx, task)
  // The description and closing record stay on disk; committing them is the person's choice.
  await pullRequestBodyFile(ctx, task, pass)

  // What the approval covers, for the landing state after it. Bookkeeping: it never fails the close,
  // but a failure is kept in the task's events, since without the record the task reads as closed.
  // An approval applied later than it was given keeps what was there at the click, so what changed
  // after it is listed as a change since the approval and never counts as approved.
  await recordApproval(ctx, task, record.branch, options.approved).catch((cause: unknown) =>
    landingRecordFailed(ctx, task, cause),
  )

  // `verified` was read before these writes. The pass is read once more at the write that the
  // shipped record is made from: code that moved in between closes as `approved`, with its commit named.
  if (pass.stands) {
    const now = await (options.passNow ?? (() => passOf(ctx, task)))().catch(
      (): ClosingPass => ({ stands: false, commit: null, code: true }),
    )
    if (!now.stands) {
      pass = now
      record.status = "approved"
      await patchReadme(ctx, task, { status: record.status })
      await pullRequestBodyFile(ctx, task, now)
    }
  }

  await ctx.fs.atomicWrite(
    closingReadyPath(task),
    `${JSON.stringify({
      closing: record,
      ...(pass.stands
        ? {}
        : {
            // Counted once, here: the header reads how many commits the passes did not cover.
            pass: {
              ...pass,
              after: await commitsAfter(ctx, task, pass.commit, options.approved?.head),
            },
          }),
    })}\n`,
  )
  return ok(record)
}
