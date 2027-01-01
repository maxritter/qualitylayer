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
  'If a helper of yours stopped, start a fresh one with the same brief. One that will not do it, or never answers: `qualitylayer done --leave "<its review: id under atWork>" --why "<why>"`; the person then reads that it did not run, and one that QualityLayer started is ended.'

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

/** What the agent says it fixed, and when; a point by its words, anything else by its id. */
export async function saidFixed(ctx: Ctx, task: Records): Promise<ReadonlyMap<unknown, number>> {
  const said = new Map<unknown, number>()
  for (const { event, fixed, id, ts } of await readEvents(ctx, task))
    if (event === "left_over" && fixed === true) said.set(id, Number(ts))
  return said
}

/** What a scan found and no longer finds is not open any more; found once more, it is asked about again. */
export async function dropGone(ctx: Ctx, task: Task, found: ReadonlySet<string>): Promise<void> {
  for (const { id, scanned } of (await leftNow(ctx, task)).values())
    if (scanned && !found.has(id)) await appendEvent(ctx, task, { event: "left_over", id })
}

export type OpenThing = { what: string; why: string; security?: true }

/** A seat's latest review that was left and that nobody answered. */
async function leftReview(
  ctx: Ctx,
  task: Records,
  { id, seat }: Review,
  left: ReadonlyMap<unknown, Left>,
): Promise<OpenThing[]> {
  const why = left.get(reviewRef(id))?.why
  if (why === undefined) return []
  const answered = (await readEnded(ctx, task, id)) !== null
  return answered ? [] : [{ what: `${SEAT_NAMES[seat]} did not run`, why }]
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
  return [...unanswered.flat(), ...hintsByReason([...left.values()])]
}

/** How many hints there are and in how many files, given the file of each. */
export function hintsWords(paths: readonly unknown[]): string {
  const files = new Set(paths).size
  return `${paths.length} code health hints in ${files === 1 ? "one file" : `${files} files`}`
}

const isHint = ({ what = "", scanned, security }: Left): boolean =>
  scanned === true && !security && /^code health\b/i.test(what)

/** Every finding with its reason; the code health hints that share one stand together. */
function hintsByReason(left: readonly Left[]): OpenThing[] {
  const said = left.flatMap((each) =>
    each.what === undefined ? [] : [{ ...each, what: each.what }],
  )
  const together = Map.groupBy(said.filter(isHint), ({ why }) => why)
  const single = said.filter((each) => !isHint(each) || together.get(each.why)?.length === 1)
  const several = [...together].filter(([, hints]) => hints.length > 1)
  return [
    ...single.map(({ what, why, security }) => ({ what, why, ...(security ? { security } : {}) })),
    ...several.map(([why, hints]) => ({ what: hintsWords(hints.map(fileOf)), why })),
  ]
}

const fileOf = ({ what }: { what: string }) =>
  what
    .split(/\s/)
    .find((word) => /\S:\d/.test(word))
    ?.split(/:\d/)[0]
    ?.replace(/^\(/, "")
