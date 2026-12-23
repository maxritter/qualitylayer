import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { isArtifactDoc } from "../artifact/format.ts"
import { helperDoc } from "../comment-handling.ts"
import { folderDoc } from "../docs/names.ts"
import { planStop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { agentActionable } from "../team/comments.ts"
import {
  type Comment,
  helperOpen,
  openReviewQuestion,
  readComments,
  writeComments,
} from "./comment-types.ts"

/** Deliver matching comments to the session under the comments lock, skipping the lock when none match. */
async function pickSessionComments(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  match: (c: Comment) => boolean,
): Promise<Comment[]> {
  // Read once without the lock: most replies find nothing, and take nothing.
  if (!(await readComments(ctx, task)).some(match)) return []
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const at = ctx.clock.now()
    const picked = current.filter(match).map((c) => ({
      ...c,
      delivered: true as const,
      pickedAt: at,
      answeredBy: "session" as const,
    }))
    if (picked.length === 0) return []
    await writeComments(
      ctx,
      task,
      current.map((c) => picked.find((p) => p.id === c.id) ?? c),
    )
    return picked
  })
}

function isFreshPassageComment(c: Comment, docs: readonly string[]): boolean {
  if (!agentActionable(c) || c.delivered === true || c.stop) return false
  if (c.kind !== undefined || c.immediate || c.build !== undefined) return false
  if (c.source !== undefined || c.answer !== undefined || c.resolved !== undefined) return false
  return docs.includes(c.doc) && !isArtifactDoc(c.doc)
}

/**
 * The person's own comments on the planning documents (`docs`) that the agent has not had yet,
 * handed over now, open gate or not: a comment on a passage reaches the agent at its next reply or
 * wait instead of waiting for the gate's decision. Item answers keep their own route
 * (`takeImmediate`, or the decision they ride with: an unsent Change turns the App's Approve into
 * changes); comments on the build, an artifact, the final review or from the team keep theirs.
 */
export async function takeFresh(
  ctx: Ctx,
  task: Task | Pick<Task, "runtimeDir">,
  docs: readonly string[],
): Promise<Comment[]> {
  const plan =
    docs.includes(folderDoc("plan")) && "stage" in task ? await planStop(ctx, task) : null
  return pickSessionComments(ctx, task, (c) => {
    if (!plan || c.stop !== plan.id) return isFreshPassageComment(c, docs)
    return !c.build && !c.anchor && agentActionable(c)
  })
}

/**
 * The person's questions on lines of the change, asked while the final review waits: handed over
 * at once, so the waiting agent answers each beside its line before the person decides. A change or
 * a replacement waits for the decision; a question a fresh helper already took is the helper's.
 */
export async function takeReviewQuestions(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Comment[]> {
  return pickSessionComments(ctx, task, (c) => openReviewQuestion(c) && c.delivered !== true)
}

/**
 * Hand the open questions `due` picks to a fresh helper, under the lock, so the session never takes
 * one the helper took: the backstop when no session waits or it did not answer in time.
 */
export async function claimForHelper(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  due: (c: Comment) => boolean,
): Promise<Comment[]> {
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const at = ctx.clock.now()
    const claimed = current
      .filter((c) => helperOpen(c) && c.answeredBy !== "helper" && due(c))
      .map((c) => ({ ...c, delivered: true as const, pickedAt: at, answeredBy: "helper" as const }))
    if (claimed.length === 0) return []
    await writeComments(
      ctx,
      task,
      current.map((c) => claimed.find((p) => p.id === c.id) ?? c),
    )
    return claimed
  })
}

type HelperSettlement = {
  answers: ReadonlyMap<string, string>
  ids: readonly string[]
  reason: string
  notes: ReadonlyMap<string, string>
  helperName?: string
  at: number
}

function settleHelperComment(c: Comment, settlement: HelperSettlement): Comment {
  if (!settlement.ids.includes(c.id) || c.answer !== undefined) return c
  const { helperNow: _now, ...rest } = c
  const answer = settlement.answers.get(c.id)?.trim()
  if (answer) {
    return {
      ...rest,
      answeredBy: "helper" as const,
      ...(settlement.helperName !== undefined ? { answeredHelper: settlement.helperName } : {}),
      answer,
      answered: settlement.at,
    }
  }
  const document = helperDoc(c.doc) && c.ask === undefined
  const back = document ? (({ delivered: _d, pickedAt: _p, ...kept }) => kept)(rest) : rest
  const noted = settlement.notes.get(c.id)?.trim()
  return noted && document
    ? { ...back, answeredBy: "helper" as const, helperNote: noted }
    : { ...back, noAnswer: settlement.reason }
}

/**
 * Record a helper's answers, each only where no answer came meanwhile, and why the rest have none.
 * A comment on a document the helper only noted (a change to apply) or could not answer goes back
 * to the session: the agent still reads it at its next reply, nothing is left with the helper.
 */
export async function settleHelperQuestions(
  ...args: [
    ctx: Ctx,
    task: Pick<Task, "runtimeDir">,
    answers: ReadonlyMap<string, string>,
    ids: readonly string[],
    reason: string,
    notes?: ReadonlyMap<string, string>,
    helperName?: string,
  ]
): Promise<void> {
  const [ctx, task, answers, ids, reason, notes = new Map(), helperName] = args
  await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const settlement: HelperSettlement = {
      answers,
      ids,
      reason,
      notes,
      helperName,
      at: ctx.clock.now(),
    }
    await writeComments(
      ctx,
      task,
      current.map((c) => settleHelperComment(c, settlement)),
    )
  })
}

/** The outside agent was told of these comments in its own window: the card says so. */
export async function markTold(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  ids: readonly string[],
): Promise<void> {
  await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const at = ctx.clock.now()
    await writeComments(
      ctx,
      task,
      current.map((c) => (ids.includes(c.id) ? { ...c, told: at } : c)),
    )
  })
}

function canMarkHelperNow(c: Comment, thread: string): boolean {
  if ((c.thread?.id ?? c.id) !== thread || !helperDoc(c.doc)) return false
  if (c.answer !== undefined || c.resolved !== undefined) return false
  // A helper that holds it now keeps it; one that failed or only noted is asked again.
  return !(c.answeredBy === "helper" && c.noAnswer === undefined && c.helperNote === undefined)
}

/**
 * "Answer now with a helper": a thread's comments nobody answered go to the helper at once, whoever
 * holds them; an earlier helper failure or note is cleared first. Returns how many it marked.
 */
export async function requestHelperNow(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  thread: string,
): Promise<number> {
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const at = ctx.clock.now()
    let marked = 0
    const next = current.map((c) => {
      if (!canMarkHelperNow(c, thread)) return c
      const { noAnswer: _n, helperNote: _h, ...rest } = c
      marked += 1
      return { ...rest, answeredBy: undefined, helperNow: at }
    })
    if (marked > 0) await writeComments(ctx, task, next)
    return marked
  })
}

/** These comments went to the pull request at `url` as notes: they are sent once. */
export async function markPullRequestNotes(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  ids: readonly string[],
  url: string,
): Promise<void> {
  await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    await writeComments(
      ctx,
      task,
      current.map((c) => (ids.includes(c.id) ? { ...c, prNote: url } : c)),
    )
  })
}

/** Ask again: the question goes back to the waiting session or a fresh helper, as when first asked. */
export async function askAgain(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  id: string,
): Promise<boolean> {
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const known = current.find((c) => c.id === id && c.ask === "question" && c.answer === undefined)
    if (known === undefined) return false
    const { delivered: _d, pickedAt: _p, answeredBy: _b, noAnswer: _n, ...fresh } = known
    await writeComments(
      ctx,
      task,
      current.map((c) => (c.id === id ? { ...fresh, created: ctx.clock.now() } : c)),
    )
    return true
  })
}
