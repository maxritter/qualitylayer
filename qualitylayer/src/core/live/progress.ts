// Where a build stands, at a glance: which step and which task of it ("step 3 of 10 · task 4 of
// 7 (T13)"), read from the build session's own progress lines and the Plan's boxes.

import type { Ctx } from "../../ctx.ts"
import { ownEditTimes } from "../git/session-edits.ts"
import { type BuildReport, buildLine, buildReports } from "../helpers.ts"
import type { Task } from "../task/store.ts"
import { taskFlow } from "../task-flow.ts"
import { underWayWords } from "./liveness.ts"

export type ProgressSlice = {
  n: number
  tasks: { id: string; checked: boolean; files?: readonly string[] }[]
}

/**
 * What the build is on, card by card: the lines the lead reported (`progress build --for T<n>`) and,
 * where it said nothing, the card whose files the task's sessions are editing. A helper the lead
 * started with its own agent tool moves the page this way too, without a word from the lead.
 */
export async function cardReports(
  ctx: Ctx,
  task: Task,
  cards: readonly { id: string; checked: boolean; files?: readonly string[] }[],
): Promise<Record<string, BuildReport>> {
  const reports = { ...(await buildReports(ctx, task)) }
  const open = cards.filter((card) => !card.checked && (card.files?.length ?? 0) > 0)
  if (open.length === 0) return reports
  const edited = await ownEditTimes(ctx, { id: task.repoId }, task.slug).catch(
    () => new Map<string, number>(),
  )
  const now = ctx.clock.now()
  // A file two open cards name counts for the earlier one, and only a recent edit says a card is
  // being built: an old one may be from a card that is ticked by now.
  const claimed = new Set<string>()
  for (const card of open) {
    const touched = (card.files ?? []).flatMap((path) => {
      const at = edited.get(path)
      if (at === undefined || now - at >= REPORT_FRESH_MS || claimed.has(path)) return []
      claimed.add(path)
      return [{ path, at }]
    })
    const latest = touched.sort((a, b) => b.at - a.at)[0]
    if (latest === undefined) continue
    const said = reports[card.id]
    if (said !== undefined && said.at >= latest.at) continue
    reports[card.id] = {
      line: said?.line ?? `editing ${latest.path.split("/").pop() ?? latest.path}`,
      at: latest.at,
      started: said?.started ?? Math.min(...touched.map((edit) => edit.at)),
    }
  }
  return reports
}

/** A task in work: its step, its newest report, and since when that step is worked on. */
export type StepActivity = {
  slice: number
  task: string
  line: string
  at: number
  started: number
}

export type BuildProgress = {
  /** Slices with a recent task report. */
  activeSlices?: number[]
  /** Every open task reported on lately, one row each; absent from an older machine. */
  activity?: StepActivity[]
  /** How many slices the Plan has. */
  slices: number
  /** The slice the build is on: its number and its place among the slices (1-based). */
  slice: { n: number; at: number } | null
  /** The task it is on, counted within its slice: "task 4 of 7 (T13)". */
  task: { id: string; at: number; of: number } | null
  done: number
  total: number
  /** Open cards the build reported on lately: the cards under way beside the ticked count. */
  underWay: number
}

/** A task report older than this no longer says the task is being built. */
const REPORT_FRESH_MS = 30 * 60_000

/**
 * What the build is doing right now, from one reading of the reports: a row for each open task that
 * was reported on lately, the newest of a slice first, and how many that is. A report older than REPORT_FRESH_MS
 * and a ticked card say nothing; one function decides it for both.
 */
export async function buildActivity(ctx: Ctx, task: Task, slices: ProgressSlice[]) {
  const reports = await cardReports(
    ctx,
    task,
    slices.flatMap((slice) => slice.tasks),
  )
  const now = ctx.clock.now()
  const rows = slices.flatMap((slice): StepActivity[] => {
    const fresh = slice.tasks
      .filter((card) => !card.checked)
      .flatMap((card) => {
        const report = reports[card.id]
        return report !== undefined && now - report.at < REPORT_FRESH_MS ? [{ card, report }] : []
      })
    const started = Math.min(...slice.tasks.flatMap((card) => reports[card.id]?.started ?? []))
    return fresh
      .sort((a, b) => b.report.at - a.report.at)
      .map(({ card, report: { line, at } }) => ({
        slice: slice.n,
        task: card.id,
        line,
        at,
        started,
      }))
  })
  return { rows, underWay: rows.length }
}

export function buildProgressOf(input: {
  slices: ProgressSlice[]
  /** The task the builder last said it works on. */
  current: string | null
}): BuildProgress {
  const { slices } = input
  const all = slices.flatMap((s) => s.tasks)
  const done = all.filter((t) => t.checked).length
  // The task it is on: the one it last named while open, else the first open box.
  const named = all.find((t) => !t.checked && t.id.toUpperCase() === input.current?.toUpperCase())
  const current = named ?? all.find((t) => !t.checked) ?? null
  const sliceOf = current !== null ? slices.find((s) => s.tasks.includes(current)) : undefined
  // The place names the Plan's slice, as the App's pill and the Outline do; how much is finished is
  // said by the task count beside it.
  return {
    slices: slices.length,
    slice: sliceOf !== undefined ? { n: sliceOf.n, at: slices.indexOf(sliceOf) + 1 } : null,
    task:
      current !== null && sliceOf !== undefined
        ? {
            id: current.id.toUpperCase(),
            at: sliceOf.tasks.indexOf(current) + 1,
            of: sliceOf.tasks.length,
          }
        : null,
    done,
    total: all.length,
    underWay: 0,
  }
}

/** "step 3 of 10 · task 4 of 7 (T13)": where the build is, a slice of the cards called a step. */
export function placeWords(p: BuildProgress): string {
  const under = underWayWords(p.underWay)
  const place = (() => {
    if (p.slice === null) return `${p.done} of ${p.total} tasks done`
    const step = `step ${p.slice.at} of ${p.slices}`
    return p.task !== null ? `${step} · task ${p.task.at} of ${p.task.of} (${p.task.id})` : step
  })()
  return under !== null ? `${place} · ${under}` : place
}

/** The progress in words, for a surface that draws and decides nothing (the band). */
export type ProgressWords = { place: string }

export function progressWords(p: BuildProgress): ProgressWords {
  return { place: placeWords(p) }
}

/** The task's build progress, read from its Plan and its build reports; null outside Implement. */
export async function readBuildProgress(ctx: Ctx, task: Task): Promise<BuildProgress | null> {
  if (task.stage !== "implement") return null
  const { plan } = await taskFlow(ctx, task)
  if (plan === null || plan.slices.length === 0) return null
  const slices = plan.slices.map((s) => ({
    n: s.n,
    tasks: s.tasks.map((t) => ({ id: t.id, checked: t.checked })),
  }))
  const line = await buildLine(ctx, task)
  const activity = await buildActivity(ctx, task, plan.slices)
  return {
    ...buildProgressOf({ slices, current: line?.task ?? null }),
    activeSlices: [...new Set(activity.rows.map((row) => row.slice))],
    activity: activity.rows,
    underWay: activity.underWay,
  }
}
