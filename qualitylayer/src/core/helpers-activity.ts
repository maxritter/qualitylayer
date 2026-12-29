// Build progress reports and Cockpit helper/review activity views.

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import type { Helper } from "./briefs.ts"
import { HELPER_FRESH_MS } from "./estimate.ts"
import { helperKind, PANEL_REVIEW_KIND, reviewKind, typicalDuration } from "./helper-history.ts"
import {
  type HelperFile,
  helperLines,
  helpersLockPath,
  helpersPath,
  readHelperFile,
  rememberSet,
} from "./helpers-store.ts"
import { reviewRuns } from "./review/cross.ts"
import { helperRoleName } from "./scaling.ts"
import type { Task } from "./task/store.ts"

/** What the build says it is doing: the task it works on, in one line. */
export type BuildLine = { task: string | null; line: string; at: number; step?: Task["stage"] }

/**
 * The latest report on one task, and when its first one came: slices built side by side each have
 * their own. A report means the task is being built; a passing `check task` makes it verified, a
 * ticked box done.
 */
export type BuildReport = { line: string; at: number; started: number }

type BuildFile = BuildLine & {
  reports?: Record<string, BuildReport>
  /** The newest lines, oldest first. */
  lines?: { line: string; at: number }[]
}

const KEPT_LINES = 5

const buildPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "build-progress.json")

export async function reportBuild(
  ctx: Ctx,
  task: Task,
  report: { task?: string; line: string },
): Promise<BuildLine> {
  const id = report.task?.toUpperCase() ?? null
  let line = report.line.replace(/\s+/g, " ").trim()
  // The task is shown beside the line; an agent that repeats it would show it twice.
  if (id !== null && line.toUpperCase().startsWith(`${id} `)) line = line.slice(id.length + 1)
  const entry: BuildLine = {
    task: id,
    line: line.slice(0, 120),
    at: ctx.clock.now(),
    step: task.stage,
  }
  await ctx.fs.mkdir(task.runtimeDir)
  const reports = await buildReports(ctx, task)
  if (entry.task !== null) {
    reports[entry.task] = {
      line: entry.line,
      at: entry.at,
      started: reports[entry.task]?.started ?? entry.at,
    }
  }
  const lines = [...(await buildLines(ctx, task)), { line: entry.line, at: entry.at }].slice(
    -KEPT_LINES,
  )
  await ctx.fs.atomicWrite(buildPath(task), `${JSON.stringify({ ...entry, reports, lines })}\n`)
  return entry
}

/** What the agent last said it does, oldest first. */
export async function buildLines(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<{ line: string; at: number }[]> {
  const file = await readBuild(ctx, task)
  if (file === null) return []
  // Until version 17: 16.0 kept the newest line alone.
  return file.lines ?? [{ line: file.line, at: file.at }]
}

async function readBuild(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<BuildFile | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(buildPath(task))) as BuildFile
  } catch {
    return null
  }
}

export async function buildLine(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<BuildLine | null> {
  const file = await readBuild(ctx, task)
  return file === null
    ? null
    : {
        task: file.task,
        line: file.line,
        at: file.at,
        ...(file.step ? { step: file.step } : {}),
      }
}

/** Every task the build has reported on, by task id. */
export async function buildReports(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Record<string, BuildReport>> {
  return (await readBuild(ctx, task))?.reports ?? {}
}

/** One row of the Cockpit's status box: a helper or the other agent's review. */
export type Activity = {
  id: string
  kind: "helper" | "review"
  role?: Helper["role"]
  /** The requested dispatch model, never inferred from a later configuration read. */
  model?: string
  /** Who, for a review ("Codex review"); a helper is named by its role in the step's view. */
  label: string | null
  state: "queued" | "running" | "done" | "failed" | "timed_out"
  started: number | null
  line: string | null
  at: number | null
  /** Findings in a review that came back. */
  findings: number | null
  /** How long earlier runs of this kind took on this machine (median, ms); null on a first run. */
  typical: number | null
  /** A helper: the minutes it was told it has, when it began (a Chat slice's own hand-out) and what to call it. */
  budget?: { ms: number; began: number; name: string }
}

async function markSetRecorded(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  file: HelperFile,
): Promise<void> {
  await ctx.fs.withLock(helpersLockPath(task), async () => {
    const latest = await readHelperFile(ctx, task)
    if (latest === null || latest.started !== file.started || latest.role !== file.role) return
    await ctx.fs.atomicWrite(
      helpersPath(task),
      `${JSON.stringify({ ...latest, recorded: true }, null, 2)}\n`,
    )
  })
}

function buildHelperActivityRow(
  line: { id: string; line: string | null; at: number | null; done: boolean },
  file: HelperFile,
  role: Helper["role"] | undefined,
  typical: number | null,
): Activity {
  const slice = file.slices?.[line.id]
  const model = file.offers?.[line.id]?.model
  const budget =
    role !== undefined && file.minutes !== undefined
      ? {
          ms: file.minutes * 60_000,
          began: slice?.at ?? file.started,
          name: `The ${helperRoleName(role)} helper${slice !== undefined ? ` for step ${slice.n}` : ""}`,
        }
      : undefined
  return {
    id: line.id,
    kind: "helper",
    ...(role !== undefined ? { role } : {}),
    ...(model ? { model } : {}),
    label: null,
    state: line.done ? "done" : line.at === null ? "queued" : "running",
    started: file.lines[line.id]?.started ?? null,
    line: line.line,
    at: line.at,
    findings: null,
    typical,
    ...(budget !== undefined ? { budget } : {}),
  }
}

async function helperActivityRows(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "stage">,
  file: HelperFile,
): Promise<Activity[]> {
  const typicals = new Map<string, number | null>()
  const typicalOf = async (role: Helper["role"] | undefined) => {
    if (role === undefined) return null
    if (!typicals.has(role)) typicals.set(role, await typicalDuration(ctx, helperKind(role)))
    return typicals.get(role) ?? null
  }
  const rows: Activity[] = []
  for (const line of await helperLines(ctx, task)) {
    const role =
      file.slices?.[line.id] !== undefined ? "slice" : (file.roles?.[line.id] ?? file.role)
    rows.push(buildHelperActivityRow(line, file, role, await typicalOf(role)))
  }
  return rows
}

async function reviewActivityRows(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "stage">,
): Promise<Activity[]> {
  const rows: Activity[] = []
  for (const run of await reviewRuns(ctx, task)) {
    const label =
      run.panel !== undefined
        ? `Panel review · ${run.panel.members
            .filter((m) => m.round1 === "running" || m.round1 === "done")
            .map((m) => m.name)
            .join(", ")}`
        : `${run.name} review`
    const kind = run.panel !== undefined ? PANEL_REVIEW_KIND : reviewKind(run.point, run.by)
    rows.push({
      id: `review-${run.point}`,
      kind: "review",
      label,
      state: run.state,
      started: run.started,
      line: run.line ?? null,
      at: run.at ?? null,
      findings: run.findings ?? null,
      typical: run.state === "running" ? await typicalDuration(ctx, kind) : null,
    })
  }
  return rows
}

/**
 * The helpers handed out in the task's current stage and every review the task
 * started, each with its state and start time. Helpers of an earlier stage are
 * over, so they are not listed.
 */
export async function activity(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "stage">,
  options: { remember?: boolean } = {},
): Promise<Activity[]> {
  const file = await readHelperFile(ctx, task)
  // A recorded set is over, even when the task is still in its stage.
  const current = file?.stage === task.stage && file?.recorded !== true
  // A set of an earlier stage is over: it goes into the history the first time anyone looks.
  if (options.remember !== false && file !== null && !current && (await rememberSet(ctx, file)))
    await markSetRecorded(ctx, task, file)
  const helperRows = current && file !== null ? await helperActivityRows(ctx, task, file) : []
  return [...helperRows, ...(await reviewActivityRows(ctx, task))]
}

/**
 * What runs now beside a waiting gate: the other agent's review while its process lives, and
 * helpers that reported a line lately (a set leaves no mark when it ends, so silence ends it).
 */
export async function runningNow(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "stage">,
): Promise<Activity[]> {
  const now = ctx.clock.now()
  return (await activity(ctx, task)).filter(
    (row) =>
      row.state === "running" &&
      (row.kind === "review" || (row.at !== null && now - row.at < HELPER_FRESH_MS)),
  )
}
