// `qualitylayer gate decide approve | changes "<remark>" [--asked "<the person's words>"]`.

import { taskRequest } from "../../core/factory-runtime/person-request.ts"
import { gateStop, hasFeedback } from "../../core/gate/comment-round.ts"
import * as gate from "../../core/gate/gate.ts"
import { foreignBuildLead } from "../../core/handoff/outside.ts"
import { foreignLeadRefusal } from "../../core/handoff/outside-actions.ts"
import { shipCommand } from "../../core/next/ship.ts"
import { planApprovedReply } from "../../core/next-ship.ts"
import { whoDecides } from "../../core/run/person-asked.ts"
import { requestWords, unsureWords } from "../../core/ship/publish-choices.ts"
import { openedByHand } from "../../core/ship/publish-facts.ts"
import { picksFromRecord } from "../../core/task/picker-completion.ts"
import { approvesInAgent } from "../../core/task/sides.ts"
import { loadTask, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { approveLater } from "./gate-decide-later.ts"
import { alreadyDecidedReply } from "./gate-decided.ts"
import { personDecides } from "./person-words.ts"
import { approvesAnother, decideOwnStage } from "./stage-decide.ts"

type Caller = ReturnType<typeof whoDecides>
/** Only the person at a terminal of their own is no session. */
const isPerson = (caller: Caller): boolean => caller.ok && caller.data === null

async function recordChangesDecision(
  ctx: Ctx,
  task: Task,
  current: gate.GateFile | null,
  input: { args: string[]; caller: Caller; asked: string | undefined },
): Promise<Result<unknown>> {
  const { args, caller, asked } = input
  const remark = args.slice(1).join(" ").trim()
  const words = asked ?? (remark || undefined)
  // Approving in the App, a change an agent asks for by itself only sends the task back to work.
  if (asked !== undefined || (approvesInAgent(task) && !isPerson(caller))) {
    const since = current?.opened ?? Number.NEGATIVE_INFINITY
    const theirs = await personDecides(ctx, task, {
      quote: words,
      since,
      what: "asks for changes here",
    })
    if (!theirs.ok) return theirs
  }
  if (
    !remark &&
    (!current || !(await hasFeedback(ctx, task, await gateStop(ctx, task, current.target))))
  ) {
    return err({ code: "bad_args", message: 'usage: qualitylayer gate decide changes "<remark>"' })
  }
  const recorded = await gate.record(ctx, task, "changes", { remark })
  if (!recorded.ok || recorded.data.target !== gate.FINAL) return recorded
  const request = await taskRequest(ctx, task)
  const reply = { ...recorded.data, ...(request === null ? {} : { message: request }) }
  return ok({ ...reply, then_do: "qualitylayer next" })
}

/** What the agent does after the final approval, also when the same words ask for the pull request. */
async function afterFinalApproval(ctx: Ctx, task: Task) {
  const now = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
  const unsure = (await gate.readGate(ctx, task))?.approvedChange?.unsure
  const first = unsure
    ? ` First tell them, before anything is committed: ${unsureWords(unsure)}`
    : ""
  return {
    message: `The change is approved.${first} When their words ask for the pull request too, ${requestWords(task.slug, await openedByHand(ctx, task))}`,
    then_do: now?.stage === "shipped" ? shipCommand(task.slug) : "qualitylayer next",
  }
}

/** Only the person approves: at a terminal of their own, or in this chat, in whatever words. */
async function recordApproval(
  ctx: Ctx,
  task: Task,
  current: gate.GateFile | null,
  asked: string | undefined,
): Promise<Result<unknown>> {
  const said = await personDecides(ctx, task, {
    quote: asked,
    since: current?.opened ?? Number.NEGATIVE_INFINITY,
    what: `approves ${current?.target === gate.FINAL ? "the change" : "the Plan"}`,
  })
  if (!said.ok) return said
  const recorded = await gate.record(ctx, task, "approved", {
    ...(said.data === null ? {} : { asked: said.data.message }),
  })
  // The Plan's approval: the stop that honours Settings' handover (here, or a fresh session).
  // A person at a terminal of their own is no session that builds: the record is their reply.
  if (said.data === null || !recorded.ok || recorded.data.decision !== "approved") return recorded
  if (recorded.data.target === gate.FINAL)
    return ok({ ...recorded.data, ...(await afterFinalApproval(ctx, task)) })
  const stop = await planApprovedReply(ctx, task)
  return stop === null ? recorded : ok({ ...recorded.data, ...stop })
}

export async function decideGateCmd(
  ctx: Ctx,
  task: Task,
  rest: string[],
): Promise<Result<unknown>> {
  // `--asked "<the person's words>"`: the agent records what the person asked for in this chat.
  const askedAt = rest.indexOf("--asked")
  const asked = askedAt >= 0 ? (rest[askedAt + 1] ?? "") : undefined
  const args = askedAt >= 0 ? rest.filter((_, i) => i !== askedAt && i !== askedAt + 1) : rest
  const decision = args[0]
  const approving = decision === "approve" || decision === "approved"
  const later = approving && task.stage === "shipped" ? await approveLater(ctx, task, asked) : null
  if (later !== null) return later
  const another = approving && asked ? await approvesAnother(ctx, task, asked) : null
  if (another !== null) return err({ code: "bad_args", message: another })
  const ownStage = await decideOwnStage(ctx, task, args, asked)
  if (ownStage !== null) return ownStage
  if (!approving && decision !== "changes")
    return err({
      code: "bad_args",
      message: 'usage: qualitylayer gate decide approve | changes "<remark>"',
    })
  return decideOpenGate(ctx, task, { approving, args, asked })
}

async function decideOpenGate(
  ctx: Ctx,
  task: Task,
  { approving, args, asked }: { approving: boolean; args: string[]; asked: string | undefined },
): Promise<Result<unknown>> {
  const caller = whoDecides(ctx, "decides a gate")
  const atTerminal = isPerson(caller)
  // The build's gates, up to the final Review, are its lead session's: a planner whose build
  // another session took is finished and settles nothing, whatever the person typed in it. A
  // person at a terminal of their own is no session.
  const foreign = atTerminal ? null : await foreignBuildLead(ctx, task)
  if (foreign !== null) return foreignLeadRefusal(foreign.message, task.slug)
  // The person's pick of the gate's question in this session's own picker, read from the
  // agent's record, approves as their typed words do; the agent's own words never do.
  if (!atTerminal && approving) await picksFromRecord(ctx, task)
  const currentGate = await gate.readGate(ctx, task)
  const existing = await alreadyDecidedReply(ctx, task, currentGate)
  if (existing !== null) return existing
  return approving
    ? recordApproval(ctx, task, currentGate, asked)
    : recordChangesDecision(ctx, task, currentGate, { args, asked, caller })
}
