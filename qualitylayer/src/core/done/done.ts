// `qualitylayer done`: the one command after the build. It runs what QualityLayer proves itself, says
// what is missing, hands out the reviewers that are due and opens the person's review. Called again it
// repeats only what is older than the code.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { didNotRun, shortReason } from "../code-quality/scanners/not-run.ts"
import { doneOwnStage } from "../factory-runtime/stage-done.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { reopenVerify } from "../gate/gate.ts"
import { FILE_LEFT } from "../git/left-out.ts"
import { taskFiles } from "../git/task-change.ts"
import { applyDecision } from "../next-build.ts"
import { loadTask } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import {
  atAnotherStage,
  checksAsWritten,
  leaveInStage,
  ready,
  strayArguments,
  taskAtHand,
  toVerify,
} from "./at-hand.ts"
import { ledElsewhere, onlyOthersWork } from "./change-place.ts"
import { leaveOpen, takeBackUsed } from "./leave.ts"
import { leaveStageFinding } from "./leave-stage-finding.ts"
import { findingsNow } from "./missing.ts"
import { partsShipped } from "./open-parts.ts"
import { openReview } from "./open-review.ts"
import { type Proven, prove } from "./proof.ts"
import { provesWith } from "./prove-points.ts"
import { type At, commandsFound, readsEarly, reviewed, type Step, waits } from "./review-steps.ts"
import { takeBack } from "./take-back.ts"
import type { DoneOptions, DoneReply } from "./types.ts"

/** A step that only makes ready: its refusal ends the call. */
const prepares =
  (run: (ctx: Ctx, at: At) => Promise<Result<unknown> | null>): Step =>
  async (ctx, at) => {
    const done = await run(ctx, at)
    return done === null || done.ok ? null : done
  }

/** The names Verify can take; anything else before it is a mistake, said at once. */
const FOR_VERIFY = /^(?:(?:check|point|finding|file|review|part):.+|\d+|page|environment)$/

/** What `--leave` names in a factory's stages is settled here; Verify takes the rest. */
const leavesInStage: Step = async (ctx, at) => {
  const { leave, ...rest } = at.options
  if (leave === undefined) return null
  const run = await pinnedRunOf(ctx, at.task)
  const settled = await leaveStageFinding(ctx, at.task, run, leave)
  if (settled !== null) return settled
  const own = run !== null && run.factoryId !== STANDARD_FACTORY_ID
  const early = own && at.task.stage === "implement" && !FOR_VERIFY.test(leave.what.trim())
  const left =
    (await leaveInStage(ctx, at.task, leave)) ??
    (early ? await leaveOpen(ctx, at.task, leave, []) : null)
  if (left?.ok) at.options = rest
  return left === null || left.ok ? null : left
}

/** A `--leave` that no stage took is said, never swallowed. */
const notTaken = (leave: DoneOptions["leave"], reply: Result<DoneReply>): Result<DoneReply> =>
  leave !== undefined && reply.ok
    ? ok({
        ...reply.data,
        say: `${JSON.stringify(leave.what)} was not recorded: nothing here has that name now. ${reply.data.say}`,
      })
    : reply

/** What a factory's own stages say; the task as they left it, once a Standard step holds it. */
const ownStages =
  (entered: boolean): Step =>
  async (ctx, at) => {
    const { task } = at
    const reply = await doneOwnStage(ctx, task, entered ? { entered } : at.options)
    at.task = (await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)) ?? at.task
    return reply && notTaken(at.options.leave, reply)
  }

const verifyBegins: Step = async (ctx, at) => {
  const moved = await toVerify(ctx, at.task, at.options.way)
  if (!moved.ok) return moved
  at.task = moved.data
  return null
}

const leavesFile = ({ leave }: DoneOptions): boolean =>
  leave?.what.trim().startsWith(FILE_LEFT) === true

/**
 * A file this call leaves out is no part of what is proven. A change that moved under an open review,
 * that files came after, or that fixes what was left open is checked again; an approval already saved stands.
 */
const settles: Step = async (ctx, at) => {
  const { task, options } = at
  if (options.leave && leavesFile(options)) {
    const left = await leaveOpen(ctx, task, options.leave, [])
    if (!left.ok) return left
  }
  const { out } = await taskFiles(ctx, task)
  const moved =
    options.fixed !== undefined ||
    out.some(({ as }) => as === "late") ||
    (await readVerifyMode(ctx, task)) === "rechecking"
  const reopened = moved ? await reopenVerify(ctx, task) : ok(true)
  if (reopened === null) {
    const { fixed: _taken, ...rest } = options
    return doneVerb(ctx, rest)
  }
  if (!reopened.ok) return reopened
  // Only now a file that changed under the open review counts as the change, and what it uses with it.
  await takeBackUsed(ctx, task)
  return null
}

const proves: Step = async (ctx, at) => {
  const proven = await prove(ctx, at.task)
  if (!proven.ok) return proven
  at.proven = proven.data
  return null
}

const leaves = prepares(async (ctx, { task, options, proven }) =>
  options.leave && proven && !leavesFile(options)
    ? leaveOpen(ctx, task, options.leave, await findingsNow(ctx, task, proven))
    : null,
)

/** The scans that could not run, each with why. */
const unchecked = (proven: Proven | undefined): string[] =>
  (proven?.report.security ?? [])
    .filter(didNotRun)
    .map(({ name, notChecked }) => `${name} (${shortReason(notChecked[0]?.reason ?? "unknown")})`)

const STEPS: readonly Step[] = [
  prepares((ctx, { task }) => ledElsewhere(ctx, task)),
  prepares(async (ctx, { task }) => {
    await checksAsWritten(ctx, task)
    return null
  }),
  prepares((ctx, { task, options }) => provesWith(ctx, task, options.prove)),
  prepares((ctx, { task, options }) => strayArguments(ctx, task, options)),
  prepares((ctx, { task, options }) => takeBack(ctx, task, options.fixed)),
  leavesInStage,
  // A factory's own stage may stand before its Plan is approved, so it is asked first.
  ownStages(false),
  (ctx, { task }) => atAnotherStage(ctx, task),
  prepares((ctx, { task }) => ready(ctx, task)),
  verifyBegins,
  ownStages(true),
  settles,
  partsShipped,
  readsEarly,
  proves,
  leaves,
  commandsFound,
  reviewed,
  waits,
]

const leading = (first: readonly string[], reply: Result<DoneReply>): Result<DoneReply> =>
  reply.ok ? ok({ ...reply.data, say: [...first, reply.data.say].join(" ") }) : reply

export async function doneVerb(ctx: Ctx, options: DoneOptions = {}): Promise<Result<DoneReply>> {
  const behind: string[] = []
  const found = await taskAtHand(ctx, (words) => behind.push(words))
  if (!found.ok) return found
  const applied = await applyDecision(ctx, found.data)
  if (!applied.ok) return applied
  const at: At = { task: applied.data.task, options, first: behind }
  const others = await onlyOthersWork(ctx, at.task)
  if (others !== null) behind.push(others)
  for (const step of STEPS) {
    const reply = await step(ctx, at)
    if (reply !== null) return leading(behind, reply)
  }
  return leading(behind, await openReview(ctx, at.task, unchecked(at.proven)))
}
