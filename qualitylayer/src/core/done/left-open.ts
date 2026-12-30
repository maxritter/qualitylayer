// What stays open in a change although `done` went on: the agent's `--leave` with its reason. Nothing
// passes by it. The facts line, 03-verify.md, the reply that opens the review and the pull request read
// it here, so none can keep a finding to itself.

import type { Ctx } from "../../ctx.ts"
import { appendEvent, readEvents, type Task } from "../task/store.ts"
import { type OwnSeat, type Review, readEnded, readReviews } from "./reviews.ts"

type Records = Pick<Task, "runtimeDir">

export const SEAT_NAMES: Record<OwnSeat, string> = {
  independent: "Independent review",
  security: "Security review",
}

/** The name a review is left by: `review:` and the start of its id. */
export const reviewRef = (id: string): string => `review:${id.slice(0, 8)}`

/** What to do about a reviewer that is handed out and says nothing. */
export const NO_ANSWER =
  'If a helper of yours stopped, start a fresh one with the same brief. One that will not do it, or never answers: `qualitylayer done --leave "<its id under atWork>" --why "<why>"`; the person then reads that it did not run.'

export type Left = {
  id: string
  why: string
  at: number
  /** What a finding says, as it stood when it was left. */
  what?: string
  /** Found by a tool that looks again on each change, so it is over once the tool finds it no more. */
  scanned?: true
  /** Of the security review or a security scan. */
  security?: true
}

/** What was left and still is; a point by the words it had then, anything else by its id. */
export async function leftNow(ctx: Ctx, task: Records): Promise<Map<unknown, Left>> {
  const left = new Map<unknown, Left>()
  for (const event of await readEvents(ctx, task)) {
    if (event.event === "left_over") left.delete(event.id)
    if (event.event !== "point_left") continue
    left.set(event.asked ?? event.id, {
      id: String(event.id),
      why: String(event.why),
      at: Number(event.ts),
      ...(typeof event.what === "string" ? { what: event.what } : {}),
      ...(event.scanned === true ? { scanned: true } : {}),
      ...(event.security === true ? { security: true } : {}),
    })
  }
  return left
}

/** What a scan found and no longer finds is not open any more; found once more, it is asked about again. */
export async function dropGone(ctx: Ctx, task: Task, found: ReadonlySet<string>): Promise<void> {
  for (const { id, scanned } of (await leftNow(ctx, task)).values())
    if (scanned && !found.has(id)) await appendEvent(ctx, task, { event: "left_over", id })
}

export type OpenThing = { what: string; why: string; security?: true }

/** A seat's latest review that was left: nobody answered it, or its answer could not be sorted. */
async function leftReview(
  ctx: Ctx,
  task: Records,
  { id, seat }: Review,
  left: ReadonlyMap<unknown, Left>,
): Promise<OpenThing[]> {
  const why = left.get(reviewRef(id))?.why
  if (why === undefined) return []
  const ended = await readEnded(ctx, task, id)
  if (ended === null) return [{ what: `${SEAT_NAMES[seat]} did not run`, why }]
  if (ended.unread !== true) return []
  const where = ended.answer === undefined ? "" : ` (\`${ended.answer}\`)`
  return [{ what: `${SEAT_NAMES[seat]} gave no clear answer${where}`, why }]
}

/** The findings and reviews that stay open, each with its reason, the reviews first. */
export async function leftOpen(ctx: Ctx, task: Records): Promise<OpenThing[]> {
  const left = await leftNow(ctx, task)
  if (left.size === 0) return []
  const reviews = await readReviews(ctx, task)
  const latest = (["independent", "security"] as const).flatMap(
    (seat) => reviews.findLast((review) => review.seat === seat) ?? [],
  )
  const unanswered = await Promise.all(latest.map((each) => leftReview(ctx, task, each, left)))
  const findings = [...left.values()].flatMap(({ what, why, security }) =>
    what === undefined ? [] : [{ what, why, ...(security ? { security } : {}) }],
  )
  return [...unanswered.flat(), ...hintsAsOne(findings)]
}

/** Hints on size and complexity in one entry, with the reason most of them have: nobody reads twenty. */
function hintsAsOne(findings: readonly OpenThing[]): OpenThing[] {
  const isHint = ({ what }: OpenThing) => /^code health\b/i.test(what)
  const hints = findings.filter(isHint)
  const [first] = hints
  if (first === undefined || hints.length === 1) return [...findings]
  const files = new Set(hints.map(({ what }) => /(\S+?):\d+/.exec(what)?.[1]?.replace(/^\(/, "")))
  const times = (why: string) => hints.filter((each) => each.why === why).length
  const why = hints.reduce(
    (most, each) => (times(each.why) > times(most) ? each.why : most),
    first.why,
  )
  const where = files.size === 1 ? "one file" : `${files.size} files`
  return [
    ...findings.filter((each) => !isHint(each)),
    { what: `${hints.length} code health hints in ${where}`, why },
  ]
}
