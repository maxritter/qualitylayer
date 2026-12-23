// What the person asked for when they sent the change back from its review to an earlier stage of the
// factory: that stage's brief. Their comments are the record; nothing is copied, so a comment answered
// meanwhile is off the list and one that came later is on it.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { lineOf, roundFeedback } from "../gate/comment-listing.ts"
import { onStop, openFeedback } from "../gate/comment-round.ts"
import { type Comment, readComments } from "../gate/comments.ts"
import { gateKey, readGate } from "../gate/gate-types.ts"
import type { Task } from "../task/store.ts"
import {
  changesGoTo,
  requestOf,
  sentBackByPerson,
  stageGateHold,
  standardDecides,
} from "./stage-hold.ts"
import { pinnedRunOf } from "./stage-text.ts"

/** A decision made on a factory's own page has no gate.json for a waiting terminal to read. */
export async function ownDecision(ctx: Ctx, task: Task) {
  const run = await pinnedRunOf(ctx, task)
  if (!run || run.status === "waiting-human") {
    const hold = stageGateHold(run)
    return hold ? { waiting: hold.stage.id } : null
  }
  const index = run.attempts.findIndex((a) => a.attemptId === run.executingAttemptId)
  const before = index < 0 ? run.attempts.at(-1) : run.attempts[index - 1]
  const from = before && run.pinnedSpec.blueprint.stages[before.stageId]
  const gate = before?.gates.find((g) => g.state === "changes-requested" || g.state === "approved")
  if (!gate || !from || standardDecides(from, gate)) return null
  // A terminal can wake on the factory write just before the comments write.
  const message = await ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), () =>
    personRequest(ctx, task, run),
  )
  return {
    decision: gate.state === "approved" ? "approved" : "changes",
    target: from.id,
    ...(gate.remark && from.id === run.executingStageId ? { remark: gate.remark } : {}),
    ...(message ? { message } : {}),
    then: "qualitylayer next", // NOSONAR — JSON CLI protocol string field, not a thenable
  }
}

function sentBeforeRounds(c: Comment, from: Parameters<typeof onStop>[1]) {
  if (c.build) return !c.stop
  return c.delivered && onStop(c, from)
}

/**
 * The request behind the stage at work, in the person's own words and with what to do about it; null
 * when there is no request or open note.
 */
export async function personRequest(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
): Promise<string | null> {
  const { stages } = run.pinnedSpec.blueprint
  const sent = sentBackByPerson(run)
  const gate = sent ? requestOf(sent) : undefined
  const from = sent ? stages[sent.stageId] : undefined
  const to = stages[run.executingStageId ?? ""]
  if (!gate || !from || !to || !sent) return roundFeedback(ctx, task)
  const standard = standardDecides(from, gate)
  const current = standard ? await readGate(ctx, task) : null
  const id = current ? gateKey(current) : sent.attemptId
  const open = (await readComments(ctx, task))
    .filter(openFeedback)
    .filter((c) => (c.round ? c.round.id === id : sentBeforeRounds(c, from)))
    .map(lineOf)
  // The words sent with a stage's own gate are on the run only; the Plan's and Verify's are a comment.
  if (gate.remark && !standard && from.id !== to.id) open.unshift(`- ${gate.remark}`)
  if (from.id === to.id)
    return open.length ? ["The person asked for changes:", ...open].join("\n") : null
  const lead = `The person asked for changes at ${from.displayName}, so the change is back at ${to.displayName}.`
  const goOn = `Finish ${to.displayName}: the stages after it run again and the review returns to the person.`
  if (open.length === 0) return `${lead} Nothing they asked for is open. ${goOn}`
  return [
    `${lead} They asked:`,
    ...open,
    `Make each change, then answer each with \`qualitylayer comments resolve <id> --answer "<what changed, or why nothing had to>"\`; \`qualitylayer comments list --json\` holds their full places and files. ${goOn}`,
  ].join("\n")
}

/** `personRequest` for a task's own pinned run; including earlier tasks without a run. */
export async function taskRequest(ctx: Ctx, task: Task): Promise<string | null> {
  const run = await pinnedRunOf(ctx, task)
  return run === null ? roundFeedback(ctx, task) : personRequest(ctx, task, run)
}

/** Whether the stage that took the person's last request up has ended, so nothing of it is left to hand over. */
export async function requestWorked(ctx: Ctx, task: Task): Promise<boolean> {
  const run = await pinnedRunOf(ctx, task)
  return run?.attempts.some(requestOf) === true && sentBackByPerson(run) === null
}

/** The stage a person's request sent the task back to, by its name; none where Verify fixes it itself. */
export async function requestStage(ctx: Ctx, task: Task): Promise<string | undefined> {
  const run = await pinnedRunOf(ctx, task)
  const sent = run === null ? null : sentBackByPerson(run)
  if (run === null || sent === null || sent.stageId === run.executingStageId) return undefined
  return run.pinnedSpec.blueprint.stages[run.executingStageId ?? ""]?.displayName
}

/**
 * What the agent does with a change the person asks for in its chat while they review: it goes to the
 * stage the factory names, never into Verify. Null where Verify fixes it itself, and before the review.
 */
export function chatRequestMove(
  run: ResolvedFactoryRun | null,
): { command: string; does: string; words: string } | null {
  const to = run?.status === "waiting-human" ? changesGoTo(run)?.displayName : undefined
  if (to === undefined) return null
  const command =
    'qualitylayer gate decide changes "<what should change>" --asked "<their exact words>"'
  return {
    command,
    does: `when the person asks for a change in this chat: it goes back to ${to}`,
    words: `When the person asks for a change in this chat, run \`${command}\`: it goes back to ${to}, and the stages after it run again.`,
  }
}
