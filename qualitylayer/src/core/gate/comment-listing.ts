import type { Ctx } from "../../ctx.ts"
import { ANSWER_LABEL } from "../items.ts"
import { planStop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { agentActionable } from "../team/comments.ts"
import { openFeedback } from "./comment-round.ts"
import { type Comment, readComments } from "./comment-types.ts"
import { PLAN_TARGET, readGate } from "./gate-types.ts"

/** The passage a comment is on, short enough to find it by. */
const QUOTE_MAX = 80

const quoted = (words: string): string => {
  const line = words.replace(/\s+/g, " ").trim()
  return `"${line.length > QUOTE_MAX ? `${line.slice(0, QUOTE_MAX)}…` : line}"`
}

type Spot = Omit<NonNullable<Comment["spot"]>, "places">

/** A place on a page: its part, then the words selected there. */
function spotWords({ section, target, quote }: Spot): string {
  const part = section || (quote ? undefined : target?.text)
  return [part, quote]
    .filter((words) => words !== undefined && words !== "")
    .map((words) => quoted(words as string))
    .join(": ")
}

function placesOf({ places, ...lead }: NonNullable<Comment["spot"]>): string {
  return [lead, ...(places ?? [])]
    .map(spotWords)
    .filter((words) => words !== "")
    .join(" and ")
}

function placeOf({ anchor, build, quote, spot, section }: Comment): string {
  if (anchor) return ` (${anchor.file}:${anchor.line})`
  if (build?.kind === "diff" && build.line !== undefined)
    return ` (${build.id}:${build.line}${build.end ? `-${build.end}` : ""})`
  const page = spot ? placesOf(spot) : ""
  if (page !== "") return ` (on ${page})`
  const words = [quote, section, build?.id].find(Boolean) ?? ""
  return words.trim() === "" ? "" : ` (on ${quoted(words)})`
}

export const lineOf = (comment: Comment): string => {
  const said = comment.remark.trim() || (comment.kind ? ANSWER_LABEL[comment.kind] : "")
  const theirs = comment.from_someone_else ? `\n${comment.from_someone_else}` : ""
  return `- ${comment.id}${placeOf(comment)}: ${said}${theirs}`
}

/** The planner hears a page or passage while the gate is open. Other drafts stay with the person. */
export async function listedComments(ctx: Ctx, task: Task): Promise<Comment[]> {
  const comments = await readComments(ctx, task)
  const gate = task.stage === "plan" ? await readGate(ctx, task) : null
  const planning = gate?.target === PLAN_TARGET && gate.decision === "pending"
  const plan = planning ? await planStop(ctx, task) : null
  return comments.filter((c) => {
    if (c.round) return openFeedback(c)
    if (!c.stop) return agentActionable(c, "resolve")
    if (c.stop !== plan?.id || c.build || c.anchor) return false
    return openFeedback(c)
  })
}

/** An approval carries notes, never another instruction to change the approved work. */
export async function roundFeedback(ctx: Ctx, task: Task): Promise<string | null> {
  const comments = await listedComments(ctx, task)
  const lines: string[] = []
  const pending = comments.filter((c) => c.stop && !c.round)
  if (pending.length) lines.push("Plan feedback:", ...pending.map(lineOf))
  for (const decision of ["changes", "approved"]) {
    const group = comments.filter((c) => c.round?.decision === decision)
    if (group.length)
      lines.push(
        decision === "changes" ? "The person asked for changes:" : "Notes sent with approval:",
        ...group.map(lineOf),
      )
  }
  return lines.length ? lines.join("\n") : null
}

/** The build and Verify may already include the request in their own instructions. */
export async function withRoundBrief(ctx: Ctx, task: Task, payload: Record<string, unknown>) {
  const given = [payload.message, payload.instructions].join("\n")
  const missing = (await readComments(ctx, task)).filter(
    (c) => c.round && openFeedback(c) && !given.includes(lineOf(c)),
  )
  if (!missing.length) return payload
  const earlier = Array.isArray(payload.comments) ? payload.comments : []
  return { ...payload, comments: [...earlier, ...missing] }
}
