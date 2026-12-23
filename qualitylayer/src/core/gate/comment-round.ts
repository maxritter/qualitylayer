// One selection for the App, chat and terminal. A page may have changed name or contents
// since the person marked it. Its stop, not the current revision, owns the comment.
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { folderDoc } from "../docs/names.ts"
import { stopPageName, stopPageOfFile } from "../stop/names.ts"
import { finalStop, planStop, type Stop } from "../stop/stops.ts"
import { currentTaskRecordOwner } from "../task/answer-migration.ts"
import type { Task } from "../task/store.ts"
import { agentActionable } from "../team/comments.ts"
import { type Comment, codeLine, newId, readComments, writeComments } from "./comment-types.ts"
import { FINAL, type GateFile, gateKey, PLAN_TARGET } from "./gate-types.ts"
import { reviewTargets } from "./revision.ts"

type Round = NonNullable<Comment["round"]>
type Scope = Pick<Stop, "id" | "surface">

export async function gateStop(ctx: Ctx, task: Task, target: string): Promise<Scope> {
  if (target === PLAN_TARGET) return (await planStop(ctx, task)) ?? { id: "plan", surface: "plan" }
  return (await finalStop(ctx, task)) ?? { id: "verify", surface: "verify" }
}

export function openFeedback(c: Comment): boolean {
  return (
    c.source === undefined &&
    c.resolved === undefined &&
    c.answer === undefined &&
    agentActionable(c, "resolve")
  )
}

export function onStop(c: Comment, stop: Scope): boolean {
  if (c.stop) return c.stop === stop.id
  if (c.build) return false
  if (stopPageOfFile(c.doc) === stopPageName(stop.id)) return true
  if (stop.surface === "plan") return reviewTargets(PLAN_TARGET).includes(c.doc) || !!c.anchor
  return c.doc === FINAL || (stop.surface === "verify" && c.doc === folderDoc("verify"))
}

export async function hasFeedback(ctx: Ctx, task: Task, stop: Scope) {
  return (await readComments(ctx, task)).some(
    (c) => !c.round && !c.kind && openFeedback(c) && onStop(c, stop),
  )
}

/**
 * With the final approval, a comment on a line of the code goes to the pull request (Max, 20 October):
 * it takes its place in the round and is never work for the agent.
 */
const finalApproval = (stop: Pick<Stop, "surface">, round: Round): boolean =>
  stop.surface === "verify" && round.decision === "approved"

function handed(c: Comment, round: Round, final: boolean): Comment {
  if (c.kind || c.immediate) return { ...c, delivered: true }
  const note = final && codeLine(c) !== null ? { for: "pull-request" as const } : {}
  return { ...c, delivered: true, round, ...note }
}

function draftIds(
  current: Comment[],
  answers: readonly Comment[],
  { stop, round }: { stop: Scope; round: Round },
) {
  const ids = new Set(
    answers
      .filter((c) => c.kind || c.immediate)
      .filter(openFeedback)
      .map((c) => c.id),
  )
  for (const c of current) {
    if (c.round || c.kind || c.immediate) continue
    // A question on a line keeps its own way to an answer (comment-workers.ts).
    if (c.ask === "question" && finalApproval(stop, round)) continue
    if (openFeedback(c) && onStop(c, stop)) ids.add(c.id)
  }
  return ids
}

/** Keep the draft list still until the decision is saved. A refused or duplicate decision takes nothing. */
export async function withCommentRound<T>(
  ctx: Ctx,
  task: Task,
  input: {
    stop: Scope
    round: Round
    save: (ids: string[]) => Promise<T>
    accepted: (result: T) => boolean
    answers?: readonly Comment[]
  },
): Promise<T> {
  const { stop, round, save, accepted, answers = [] } = input
  if (await currentTaskRecordOwner(ctx, task)) return save([])
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const ids = draftIds(current, answers, { stop, round })
    const result = await save([...ids])
    if (ids.size && accepted(result))
      await writeComments(
        ctx,
        task,
        current.map((c) => (ids.has(c.id) ? handed(c, round, finalApproval(stop, round)) : c)),
      )
    return result
  })
}

/** A process can stop between the gate write and the comments write. Only finish that exact batch. */
export async function recoverRound(ctx: Ctx, task: Task, gate: GateFile) {
  if (!gate.commentIds?.length || gate.decision === "pending") return
  const ids = new Set(gate.commentIds)
  const round: Round = { id: gateKey(gate), decision: gate.decision }
  const final = finalApproval(await gateStop(ctx, task, gate.target), round)
  const missing = (c: Comment) => {
    if (!ids.has(c.id) || !openFeedback(c)) return false
    return c.kind || c.immediate ? !c.delivered : !c.round
  }
  if (!(await readComments(ctx, task)).some(missing)) return
  await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    await writeComments(
      ctx,
      task,
      current.map((c) => (missing(c) ? handed(c, round, final) : c)),
    )
  })
}

/** A typed request belongs only to its own gate. Replaying it must not release later drafts. */
export async function recordRequestComment(
  ctx: Ctx,
  task: Task,
  id: string,
  doc: string,
  text: string,
) {
  await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const recorded = current.some((c) => {
      if (c.doc !== doc || c.remark.trim() !== text) return false
      return c.round ? c.round.id === id : c.delivered && openFeedback(c)
    })
    if (recorded) return
    await writeComments(ctx, task, [
      ...current,
      {
        id: newId(ctx, current),
        doc,
        quote: "",
        remark: text,
        created: ctx.clock.now(),
        delivered: true,
        round: { id, decision: "changes" },
      },
    ])
  })
}
