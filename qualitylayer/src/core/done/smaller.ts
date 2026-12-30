// Smaller findings: bugs a reviewer rated medium or low. They hold nothing up, and they are shown: in the
// App's row, in 03-verify.md, to the agent when the review opens, and counted in the pull request.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import {
  type Ended,
  type Files,
  isSmall,
  movedFiles,
  type OwnSeat,
  type Review,
  readEnded,
  readReviews,
} from "./reviews.ts"

export type Smaller = { seat: OwnSeat; text: string }

const NOTED = /^\W*bug\s+(?=(?:medium|low|info)\b)/i

/** What of a reviewer's lines is a smaller bug, also one it wrote down as a note. */
function smallerIn(seat: OwnSeat, { item, verdict, text }: VerdictEntry): string[] {
  if (item !== "review") return []
  if (verdict === "note") return NOTED.test(text) ? [text.replace(NOTED, "")] : []
  return verdict === "fail" && isSmall(seat, text) ? [text] : []
}

/** The files a finding names that hold something else now than when it was written. */
const touched = (text: string, then: Files, now: Files): string[] =>
  movedFiles(then, now).filter((path) => text.includes(path))

/** The files that moved since and that a smaller finding names: its reviewer reads them again. */
export const smallerTouched = (found: readonly Smaller[], then: Files, now: Files): string[] => [
  ...new Set(found.flatMap(({ text }) => touched(text, then, now))),
]

type Read = { review: Review; ended: Ended; texts: string[] }

/** Whether a later look of the same reviewer read what this finding names once more: then that one counts. */
const readAgain = (text: string, { ended }: Read, later: readonly Read[]): boolean =>
  later.some(({ review }) => touched(text, ended.files, review.files).length > 0)

/** What a reviewer found smaller and what still stands, in its order. */
export async function smallerOf(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  seat: OwnSeat,
): Promise<Smaller[]> {
  const reads: Read[] = []
  for (const review of (await readReviews(ctx, task)).filter((each) => each.seat === seat)) {
    const ended = await readEnded(ctx, task, review.id)
    if (ended === null) continue
    const lines = await readAllVerdictEntries(ctx, task, review.id)
    reads.push({ review, ended, texts: lines.flatMap((entry) => smallerIn(seat, entry)) })
  }
  const standing = reads.flatMap((read, at) =>
    read.texts.filter((text) => !readAgain(text, read, reads.slice(at + 1))),
  )
  return [...new Set(standing)].map((text) => ({ seat, text }))
}

/** Every smaller finding that stands, the security review's first. */
export async function smallerFindings(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Smaller[]> {
  return [
    ...(await smallerOf(ctx, task, "security")),
    ...(await smallerOf(ctx, task, "independent")),
  ]
}
