// What `evidence add` and `evidence shot` read alike: whose run a record is and what it shows.

import { pointNamed } from "../../core/done/points.ts"
import {
  type EvidenceSource,
  isAcceptanceStep,
  isBefore,
  isEvidenceMode,
  isRunId,
} from "../../core/review/screen-evidence.ts"
import { type TakenOn, takenOn } from "../../core/review/taken-on.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"

export type Flags = Record<string, string | true>

export const bad = (message: string) => err({ code: "bad_args" as const, message })

/** An option the command does not know, by its name: the reply says which one it was. */
export function unknownEvidenceOption(
  flags: Flags,
  known: readonly string[],
  usage: string,
): string | null {
  const unknown = Object.keys(flags).filter((name) => !known.includes(name))
  if (unknown.length === 0) return null
  return `Unknown evidence option ${unknown.map((name) => `--${name.split("=")[0]}`).join(", ")}. ${usage}`
}

export const isTheme = (theme: unknown): theme is "light" | "dark" =>
  theme === "light" || theme === "dark"

export const WRONG_THEME = "--theme must be light or dark"

/** The Done means sentences an option names, `2` or `1,3`; null for anything else. */
export function pointsOf(named: string | true | undefined): number[] | null {
  const numbers = String(named).split(",").map(Number)
  return numbers.every((n) => Number.isSafeInteger(n) && n > 0) ? [...new Set(numbers)] : null
}

type Shown = Pick<EvidenceSource, "point" | "step">

/** What the record shows: points of Done means, or nothing named. A string says what is wrong. */
function shownBy({ point, step }: Flags): Shown[] | string {
  if (point !== undefined)
    return (
      pointsOf(point)?.map((n) => ({ point: n })) ??
      "--point is the number of a Done means sentence, or several: --point 2,3"
    )
  if (step === undefined) return [{}]
  // Until version 17: the acceptance steps of a Plan of 16.0.
  const named = String(step).toUpperCase()
  return isAcceptanceStep(named)
    ? [{ step: named }]
    : "--step names an acceptance step of the Plan: A1, A2, …"
}

/** Where a record came from: the run, each Done means point it shows, and how the run happened. */
export function evidenceSources(flags: Flags): EvidenceSource[] | string {
  const { mode = "scripted" } = flags
  if (!isEvidenceMode(mode)) return "--mode is scripted or real-session: how this run happened"
  // A run has one mode, so each has a name of its own where none is given.
  const { run = mode === "scripted" ? "build" : "session" } = flags
  if (!isRunId(run)) return "--run needs the run's name: letters, digits, . _ - (at most 64)"
  const shown = shownBy(flags)
  return typeof shown === "string" ? shown : shown.map((each) => ({ run, ...each, mode }))
}

export type TakenSource = EvidenceSource & TakenOn

/** `takenSource` for each point, or the first that is wrong. */
export async function takenSources(
  ctx: Ctx,
  task: Task,
  from: readonly EvidenceSource[],
): Promise<Result<TakenSource[]>> {
  const taken: TakenSource[] = []
  for (const each of from) {
    const source = await takenSource(ctx, task, each)
    if (!source.ok) return source
    taken.push(source.data)
  }
  return ok(taken)
}

/**
 * The source with the code it shows and the words its point has now: a point that is reworded later is no
 * longer shown by it, and what was taken before the build shows none.
 */
async function takenSource(
  ctx: Ctx,
  task: Task,
  from: EvidenceSource,
): Promise<Result<TakenSource>> {
  const { run, mode } = from
  const taken = await takenOn(ctx, task).catch((cause: Error) => cause)
  if (taken instanceof Error) return bad(taken.message)
  if (isBefore(taken)) return ok({ run, mode, ...taken })
  if (from.point === undefined) return ok({ ...from, ...taken })
  const point = await pointNamed(ctx, task, from.point)
  return point.ok ? ok({ ...from, asked: point.data.outcome, ...taken }) : point
}

/** The points a reply names: one by itself, several together, none where nothing was named. */
export function pointsSaid(points: readonly number[]): { point?: number; points?: number[] } {
  const [point] = points
  if (point === undefined) return {}
  return points.length === 1 ? { point } : { points: [...points] }
}

/** What a reply adds where the evidence shows the state before the change. */
export const beforeNote = (row: { buildRevision: string }): { note?: string } =>
  isBefore(row)
    ? {
        note: "Taken before the build changed anything: it is kept as the state before the change and proves no Done means sentence.",
      }
    : {}
