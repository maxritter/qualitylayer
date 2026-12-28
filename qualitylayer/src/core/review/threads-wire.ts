// The comment a team's review was carried in, and the check of what a thread is about.

import type { TeamComment } from "../team/comments.ts"
import { isRecord } from "../team/own-log.ts"
import { REVIEW_KINDS, type ReviewAnchor, type ReviewKind } from "./threads.ts"

export { fromWire } from "./threads-from-wire.ts"

/** A word said in the review, as a comment on the team backend: the structure rides in `quote`. */
export type WireComment = Omit<TeamComment, "remote_id" | "taken">

export const FALLBACK_REMARK = "commented"

/** A well-formed anchor from untrusted input, or undefined. */
export function reviewAnchor(value: unknown): ReviewAnchor | undefined {
  if (!isRecord(value)) return undefined
  const { kind, id, quote, line, side, stamp } = value
  if (!(REVIEW_KINDS as readonly unknown[]).includes(kind)) return undefined
  if (typeof id !== "string" || id === "" || id.length > 1000) return undefined
  return {
    kind: kind as ReviewKind,
    id,
    ...(typeof quote === "string" && quote !== "" ? { quote: quote.slice(0, 300) } : {}),
    ...(typeof line === "number" && Number.isInteger(line) && line >= 0 ? { line } : {}),
    ...(side === "old" || side === "new" ? { side } : {}),
    ...(typeof stamp === "string" && /^[a-f0-9]{64}$/.test(stamp) ? { stamp } : {}),
  }
}
