// Who may change what the person approved: the person at a terminal of their own, or an agent that
// quotes what they said since the approval, in its chat or in the App.

import { pickOf } from "#engine"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { ownTexts } from "../artifact/page-changes.ts"
import { readVerifyExit } from "../next/verify-exit-file.ts"
import { aboutTask, askedInChat, whoDecides } from "../run/person-asked.ts"
import { asksBack, saidInFull } from "../task/prompt-words.ts"
import { answeredQuestions } from "../task/question.ts"
import { readEvents, type Task } from "../task/store.ts"
import { readComments } from "./comments.ts"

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
  // Verify's exit hands the agent the words behind the choice's number: "1, only the API".
  const exit = await readVerifyExit(ctx, task)
  const picked =
    exit &&
    pickOf(
      exit,
      answered.findLast(({ id }) => id === exit.id),
    )
  if (picked?.words) answers.push(picked.words)
  // A note they wrote before they approved and nobody had answered by then went along as work to do.
  const comments = (await readComments(ctx, task))
    .filter(({ source, via }) => !source && !via)
    .filter(({ answered, resolved }) => (answered ?? resolved ?? Infinity) > since)
    .map(({ remark }) => ownTexts(remark))
  return [...answers, ...comments].some((said) => saidInFull(said, quote, { pasted: true }))
}

/** Whether the person asked for this change of their approved Plan, or how they can. */
export async function agreedByPerson(
  ctx: Ctx,
  task: Task,
  quote: string | undefined,
): Promise<Result<true>> {
  const caller = whoDecides(ctx, WHAT)
  if (!caller.ok) return caller
  if (caller.data === null) return ok(true)
  const since = await planApprovedAt(ctx, task)
  if (quote && !asksBack(quote) && (await saidOnTask(ctx, task, quote, since))) return ok(true)
  const about = aboutTask(ctx, task)
  const asked = await askedInChat(ctx, caller.data, { quote, what: WHAT, about, since })
  return asked.ok ? ok(true) : asked
}
