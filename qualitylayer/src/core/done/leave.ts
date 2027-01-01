// `done --leave <id> --why "<why>"`: what truly cannot be done stays open, with the agent's reason.
// Nothing passes by it: the person's review shows it open, and why (left-open.ts).

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { runBaseCheck } from "../checks-base.ts"
import { leaveStageReview } from "../factory-runtime/stage-review-verdict.ts"
import { FILE_LEFT } from "../git/left-out.ts"
import { taskFiles } from "../git/task-change.ts"
import { usedBy } from "../git/uses-file.ts"
import { reportProgress } from "../helpers.ts"
import { leaveRed } from "../next/left-red.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { reviewRef, SEAT_NAMES } from "./left-open.ts"
import { pointNamed } from "./points.ts"
import { filesNow, readEnded, readReviews } from "./reviews.ts"
import { leaveSecondOpinion, SECOND_OPINION } from "./second-opinion.ts"

const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim()
const bad = (message: string) => err({ code: "bad_args", message })

/** What a tool, a reviewer or the second opinion found, by the id `done` names it with. */
export type Finding = { id: string; what: string; scanned?: true; security?: true }

/** The ids in one `--leave`: findings may share a call and its reason, everything else comes alone. */
export function idsIn(what: string): string[] {
  const parts = what.split(/[\s,]+/).filter(Boolean)
  return parts.every((part) => /^finding:\w+$/.test(part)) ? [...new Set(parts)] : [what.trim()]
}

export const unknownIds = (ids: readonly string[]): string =>
  `Nothing was recorded: ${ids.join(", ")} ${ids.length === 1 ? "is" : "are"} not open here now. \`qualitylayer done\` names each open thing with its id.`

/** Records the reason; `name` is what the id says behind its kind. */
type Leave = (ctx: Ctx, task: Task, name: string, why: string) => Promise<Result<unknown>>

async function leaveEvent(
  ctx: Ctx,
  task: Task,
  left: { id: string; why: string } & Record<string, unknown>,
): Promise<Result<unknown>> {
  await appendEvent(ctx, task, { event: "point_left", by: "agent", ...left })
  return ok(left)
}

const leaveCheck: Leave = async (ctx, task, check, why) => {
  // Whether it was red before this change stands beside the reason.
  await runBaseCheck(ctx, task, { only: [check] }).catch(() => null)
  return leaveRed(ctx, task, { why, check })
}

const leavePoint: Leave = async (ctx, task, n, why) => {
  const point = await pointNamed(ctx, task, Number(n))
  if (!point.ok) return point
  return leaveEvent(ctx, task, { id: `point:${n}`, asked: point.data.outcome, why })
}

const leaveFile: Leave = async (ctx, task, path, why) => {
  const { own } = await taskFiles(ctx, task)
  if (!own.includes(path))
    return bad(`${path} is no uncommitted file of this change, so there is nothing to leave out.`)
  const user = await usedInChange(ctx, task, path)
  return user === null
    ? leaveEvent(ctx, task, { id: `${FILE_LEFT}${path}`, why })
    : bad(
        `${user} uses it, so the change does not work without ${path}. Keep it in the change, or take that use out first.`,
      )
}

const usedInChange = async (ctx: Ctx, task: Task, path: string): Promise<string | null> =>
  usedBy(ctx, task.repoRoot, path, Object.keys(await filesNow(ctx, task)))

/** A file left out before the change came to use it is part of it again: without it nothing works. */
export async function takeBackUsed(ctx: Ctx, task: Task): Promise<void> {
  for (const { path, as } of (await taskFiles(ctx, task)).out)
    if (as === "left" && (await usedInChange(ctx, task, path)) !== null)
      await appendEvent(ctx, task, { event: "left_over", id: `${FILE_LEFT}${path}` })
}

/** A reviewer that never answers; `name` its id or its helper's. One that QualityLayer started is ended. */
const leaveReview: Leave = async (ctx, task, name, why) => {
  if (`review:${name}` === SECOND_OPINION && (await leaveSecondOpinion(ctx, task, why)))
    return ok(name)
  const all = await readReviews(ctx, task)
  const found = all.find(({ id, helper }) => reviewRef(id) === `review:${name}` || helper === name)
  if (found === undefined) return leaveStageReview(ctx, task, name, why)
  const ended = await readEnded(ctx, task, found.id)
  if (ended !== null)
    return bad(
      `${SEAT_NAMES[found.seat]} has answered. \`qualitylayer done\` names what it found, each with its id.`,
    )
  await reportProgress(ctx, found.helper, "done").catch(() => false)
  return leaveEvent(ctx, task, { id: reviewRef(found.id), why })
}

const KINDS: readonly [RegExp, Leave][] = [
  [/^check:(.+)$/, leaveCheck],
  [/^(?:point:)?(\d+)$/, leavePoint],
  // The name of its helper alone is the reviewer too.
  [/^(?:review:|(?=(?:[js]\d+|review)-))(.+)$/, leaveReview],
  [/^file:(.+)$/, leaveFile],
  [/^(page|environment)$/, (ctx, task, id, why) => leaveEvent(ctx, task, { id, why })],
]

/** `found`: the findings that are open now; any other `finding:` is none. */
export async function leaveOpen(
  ctx: Ctx,
  task: Task,
  given: { what: string; why: string },
  found: readonly Finding[],
): Promise<Result<unknown>> {
  const why = oneLine(given.why)
  const id = given.what.trim()
  if (why === "" || id === "")
    return bad(
      'Name what stays open and why, in one line the person reads: qualitylayer done --leave "<id>" --why "<why>"',
    )
  const ids = idsIn(id)
  const findings = ids.flatMap((each) => found.find((one) => one.id === each) ?? [])
  if (ids.length > 1 && findings.length < ids.length)
    return bad(unknownIds(ids.filter((each) => !findings.some((one) => one.id === each))))
  for (const finding of findings) await leaveEvent(ctx, task, { ...finding, why })
  if (findings.length > 0) return ok(findings)
  for (const [form, leave] of KINDS) {
    const name = form.exec(id)?.[1]
    if (name !== undefined) return leave(ctx, task, name, why)
  }
  return bad(
    `Nothing open here is called ${JSON.stringify(id)}. \`qualitylayer done\` names each open thing with its id.`,
  )
}
