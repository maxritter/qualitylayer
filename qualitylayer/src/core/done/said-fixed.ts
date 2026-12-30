// `done --fixed "<id>"`: the agent fixed what it had left with a reason. The reason is taken back, and the
// finding is open until whoever found it was handed the code again. The agent's word alone never closes it.

import { type Ctx, err, type Result } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { stageFindingId } from "../factory-runtime/stage-findings.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { leftRed } from "../red-checks.ts"
import { appendEvent, readEvents, type Task } from "../task/store.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { idsIn, type Finding as Leavable, unknownIds } from "./leave.ts"
import { leftNow } from "./left-open.ts"
import { type Finding, findingsOf, type OwnSeat, readEnded, readReviews } from "./reviews.ts"

/** Takes back the reasons these ids were left with; an approved change keeps what the person approved. */
export async function takeBack(
  ctx: Ctx,
  task: Task,
  what: string | undefined,
): Promise<Result<never> | null> {
  if (what === undefined || task.stage === "shipped") return null
  const left = await leftNow(ctx, task)
  const keys = new Map<string, unknown>([...left].map(([key, { id }]) => [id, key]))
  for (const command of (await leftRed(ctx, task)).keys())
    keys.set(`check:${command}`, `check:${command}`)
  const ids = idsIn(what)
  const unknown = ids.filter((id) => !keys.has(id))
  if (unknown.length > 0) {
    const known = keys.size === 0 ? "" : ` Left with a reason: ${[...keys.keys()].join(", ")}.`
    return err({ code: "bad_args", message: `${unknownIds(unknown)}${known}` })
  }
  for (const id of ids) {
    const key = keys.get(id)
    const { what: words, security, scanned } = left.get(key) ?? {}
    // A scan looks again by itself; until it finds nothing there, the reason stands.
    if (scanned) continue
    await appendEvent(ctx, task, {
      event: "left_over",
      by: "agent",
      id: key,
      fixed: true,
      ...(words === undefined ? {} : { what: words }),
      ...(security ? { security } : {}),
    })
  }
  return null
}

type Said = { at: number; what?: string; security?: true }

/** What the agent says it fixed and did not leave again; a point by its words, anything else by its id. */
async function saidFixed(ctx: Ctx, task: Task): Promise<Map<unknown, Said>> {
  const said = new Map<unknown, Said>()
  for (const event of await readEvents(ctx, task)) {
    if (event.event === "point_left") said.delete(event.asked ?? event.id)
    if (event.event !== "left_over" || event.fixed !== true) continue
    said.set(event.id, {
      at: Number(event.ts),
      ...(typeof event.what === "string" ? { what: event.what } : {}),
      ...(event.security === true ? { security: true } : {}),
    })
  }
  return said
}

/** What this reviewer found, is said to be fixed, and was not handed out to be read since. */
export async function fixesToRead(ctx: Ctx, task: Task, seat: OwnSeat): Promise<Finding[]> {
  const said = await saidFixed(ctx, task)
  if (said.size === 0) return []
  const reviews = (await readReviews(ctx, task)).filter((each) => each.seat === seat)
  const open = new Map<string, { found: Finding; saidAt: number }>()
  let readAt = 0
  for (const { id, at, points } of reviews) {
    if ((await readEnded(ctx, task, id)) !== null) readAt = at
    const words = new Map(points.map(({ n, outcome }) => [n, outcome]))
    for (const found of findingsOf(seat, await readAllVerdictEntries(ctx, task, id))) {
      const fix = said.get(found.point === undefined ? found.id : words.get(found.point))
      if (fix !== undefined) open.set(found.id, { found, saidAt: fix.at })
    }
  }
  return [...open.values()].flatMap(({ found, saidAt }) => (saidAt > readAt ? [found] : []))
}

/** The review of the factory that reported the finding with this id. */
const finderOf = ({ attempts }: ResolvedFactoryRun, id: unknown): string | undefined =>
  attempts
    .flatMap(({ checkRecords = [] }) => checkRecords)
    .find(
      ({ point, stepId, findings }) =>
        point === "review" && findings.some((found) => stageFindingId(stepId, found) === id),
    )?.stepId

/** Whether the review was handed out after `since` and answered. */
function readAfter({ attempts }: ResolvedFactoryRun, review: string, since: number): boolean {
  const answered = attempts
    .flatMap(({ checkRecords = [] }) => checkRecords)
    .filter(({ point, stepId }) => point === "review" && stepId === review)
    .filter(({ outcome }) => outcome === "passed" || outcome === "failed")
    .map(({ candidateDigest }) => candidateDigest)
  return attempts
    .flatMap(({ reviewAssignments = [] }) => reviewAssignments)
    .filter(({ reviewId, at }) => reviewId === review && at >= since)
    .some(({ candidateDigest }) => answered.includes(candidateDigest))
}

/** The same for the reviews of a factory, each with the review that found it. */
export async function stageFixesToRead(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun | null,
): Promise<(Leavable & { review: string })[]> {
  if (run === null) return []
  return [...(await saidFixed(ctx, task))].flatMap(([id, { at, what, ...rest }]) => {
    const review = finderOf(run, id)
    return review === undefined || what === undefined || readAfter(run, review, at)
      ? []
      : [{ id: String(id), what, ...rest, review }]
  })
}

/** Everything that is said to be fixed and nobody read since; the points of Done means say it themselves. */
export async function unreadFixes(ctx: Ctx, task: Task): Promise<Leavable[]> {
  const said = await saidFixed(ctx, task)
  const own = [
    ...(await fixesToRead(ctx, task, "independent")),
    ...(await fixesToRead(ctx, task, "security")),
  ].flatMap(({ id }) => {
    const { what, security } = said.get(id) ?? {}
    return what === undefined ? [] : [{ id, what, ...(security ? { security } : {}) }]
  })
  const factory = await stageFixesToRead(ctx, task, await pinnedRunOf(ctx, task))
  return [...own, ...factory.map(({ review: _review, ...found }) => found)]
}
