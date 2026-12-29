// What `evidence add` and `evidence shot` read alike: whose run a record is and what it shows.

import { pointNamed } from "../../core/done/points.ts"
import {
  type EvidenceSource,
  isAcceptanceStep,
  isEvidenceMode,
  isRunId,
} from "../../core/review/screen-evidence.ts"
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

/** What the record shows: a Done means point, or nothing named. A string says what is wrong. */
function shownBy({ point, step }: Flags): Pick<EvidenceSource, "point" | "step"> | string {
  if (point !== undefined) {
    const n = Number(point)
    return Number.isSafeInteger(n) && n > 0
      ? { point: n }
      : "--point is the number of a Done means sentence: --point 2"
  }
  if (step === undefined) return {}
  // Until version 17: the acceptance steps of a Plan of 16.0.
  const named = String(step).toUpperCase()
  return isAcceptanceStep(named)
    ? { step: named }
    : "--step names an acceptance step of the Plan: A1, A2, …"
}

/** Where a record came from: the run, the Done means point it shows, and how the run happened. */
export function evidenceSource(flags: Flags): EvidenceSource | string {
  const { mode = "scripted" } = flags
  if (!isEvidenceMode(mode)) return "--mode is scripted or real-session: how this run happened"
  // A run has one mode, so each has a name of its own where none is given.
  const { run = mode === "scripted" ? "build" : "session" } = flags
  if (!isRunId(run)) return "--run needs the run's name: letters, digits, . _ - (at most 64)"
  const shown = shownBy(flags)
  return typeof shown === "string" ? shown : { run, ...shown, mode }
}

/** The source with the words its point has now: a point that is reworded later is no longer shown by it. */
export async function pointedSource(
  ctx: Ctx,
  task: Task,
  from: EvidenceSource,
): Promise<Result<EvidenceSource>> {
  if (from.point === undefined) return ok(from)
  const point = await pointNamed(ctx, task, from.point)
  return point.ok ? ok({ ...from, asked: point.data.outcome }) : point
}
