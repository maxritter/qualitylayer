// Who may change what the person approved: the person at a terminal of their own, or an agent that
// quotes what they said with the approval or since, in its chat or in the App.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { wroteOnPage } from "../artifact/page-changes.ts"
import { aboutTask } from "../run/asked-about.ts"
import { askedInChat, whoDecides } from "../run/person-asked.ts"
import { asksBack, saidByThem, saidInFull } from "../task/prompt-words.ts"
import { answeredQuestions } from "../task/question.ts"
import { readEvents, type Task } from "../task/store.ts"
import { gateStop, onStop } from "./comment-round.ts"
import { type Comment, readComments } from "./comments.ts"
import { isApproval, PLAN_TARGET, readGate } from "./gate-types.ts"

const WHAT = "changes what they approved"

/** When the person approved the Plan; undefined while no record says so. */
async function planApprovedAt(ctx: Ctx, task: Task): Promise<number | undefined> {
  const approved = (await readEvents(ctx, task)).find(
    ({ event, from }) => event === "gate_approved" && from === "plan",
  )
  return typeof approved?.ts === "number" ? approved.ts : undefined
}

/** Whether the quote is an answer or a comment the person gave on this task since then. */
async function saidOnTask(ctx: Ctx, task: Task, quote: string, since = 0): Promise<boolean> {
  const answered = (await answeredQuestions(ctx, task)).filter(
    ({ at, reopened }) => at > since && !reopened,
  )
  const answers = answered.flatMap(({ choice, note, pickedLabels = [] }) => [
    choice,
    note ?? "",
    ...pickedLabels,
  ])
  const plan = await gateStop(ctx, task, PLAN_TARGET)
  // A note on the Plan that nobody had answered when they approved it went along as work to do.
  const wentAlong = (c: Comment) =>
    onStop(c, plan) &&
    (c.answered ?? c.resolved ?? Infinity) > since &&
    c.round?.decision !== "changes"
  const comments = (await readComments(ctx, task))
    .filter(({ source, via }) => !source && !via)
    .filter((c) => c.created > since || wentAlong(c))
    .map(({ remark }) => remark)
  const said = (words: string) => saidInFull(words, quote, { pasted: true })
  return answers.some(said) || comments.some((words) => wroteOnPage(words, quote) ?? said(words))
}

/** "Go ahead, and leave the export out": the message that approved the Plan asks for this change of it. */
async function saidWithApproval(ctx: Ctx, task: Task, quote: string): Promise<boolean> {
  const approval = await readGate(ctx, task)
  if (approval?.target !== PLAN_TARGET || approval.decision !== "approved") return false
  return !isApproval(quote) && saidByThem(approval.asked ?? "", quote)
}

/**
 * Whether the person asked for this change of their approved Plan, or how they can: "with-approval" when
 * the same message approved the Plan.
 */
export async function agreedByPerson(
  ctx: Ctx,
  task: Task,
  quote: string | undefined,
): Promise<Result<"with-approval" | "since">> {
  const caller = whoDecides(ctx, WHAT)
  if (!caller.ok) return caller
  if (caller.data === null) return ok("since")
  const since = await planApprovedAt(ctx, task)
  if (quote && !asksBack(quote)) {
    if (await saidOnTask(ctx, task, quote, since)) return ok("since")
    if (await saidWithApproval(ctx, task, quote)) return ok("with-approval")
  }
  const about = aboutTask(ctx, task)
  const wish = { quote, what: WHAT, about, since, judged: true }
  const asked = await askedInChat(ctx, caller.data, wish)
  return asked.ok ? ok("since") : asked
}
