// What `comments resolve` and `artifact comments <name> resolve` ask of an answer.

import { ANSWER_EACH, type Comment } from "../../core/gate/comment-types.ts"
import { err, type Result } from "../../ctx.ts"

/** The answer given with a command; undefined where there is none, or only spaces. */
export const answerIn = (flag: unknown): string | undefined =>
  typeof flag === "string" && flag.trim() !== "" ? flag.trim() : undefined

/** Refuses to settle requests sent on an artifact without the answer they need; null without any. */
export function unanswered(
  comments: readonly Comment[],
  ids: readonly string[],
): Result<never> | null {
  const open = comments
    .filter((c) => c.artifactReview && c.answer === undefined && c.resolved === undefined)
    .filter((c) => (ids.includes("all") ? c.delivered === true : ids.includes(c.id)))
    .map(({ id }) => id)
  if (open.length === 0) return null
  return err({
    code: "bad_args",
    message: `Nothing was resolved: ${open.join(", ")} was sent on an artifact and needs an answer. ${ANSWER_EACH}`,
  })
}
