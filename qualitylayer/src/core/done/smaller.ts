// Smaller findings: bugs a reviewer rated medium or low. They hold nothing up and call nobody back. They are
// shown: in the App's row, in 03-verify.md, to the agent when the review opens, and counted in the pull request.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { filesNow, isSmall, type OwnSeat, readEnded, readReviews, stands } from "./reviews.ts"

export type Smaller = { seat: OwnSeat; text: string }

const NOTED = /^\W*bug\s+(?=(?:medium|low|info)\b)/i

/** What of a reviewer's lines is a smaller bug, also one it wrote down as a note. */
function smallerIn(seat: OwnSeat, { item, verdict, text }: VerdictEntry): string[] {
  if (item !== "review") return []
  if (verdict === "note") return NOTED.test(text) ? [text.replace(NOTED, "")] : []
  return verdict === "fail" && isSmall(seat, text) ? [text] : []
}

/** What a reviewer found smaller and what still stands, in its order. */
export async function smallerOf(ctx: Ctx, task: Task, seat: OwnSeat): Promise<Smaller[]> {
  const standing = new Set<string>()
  for (const review of (await readReviews(ctx, task)).filter((each) => each.seat === seat)) {
    const ended = await readEnded(ctx, task, review.id)
    if (ended === null) continue
    const lines = await readAllVerdictEntries(ctx, task, review.id)
    const texts = lines.flatMap((entry) => smallerIn(seat, entry))
    if (texts.length === 0) continue
    const now = await filesNow(ctx, task)
    for (const text of texts) if (stands(text, ended.files, now)) standing.add(text)
  }
  return [...standing].map((text) => ({ seat, text }))
}

/** Every smaller finding that stands, the security review's first. */
export async function smallerFindings(ctx: Ctx, task: Task): Promise<Smaller[]> {
  return [
    ...(await smallerOf(ctx, task, "security")),
    ...(await smallerOf(ctx, task, "independent")),
  ]
}
