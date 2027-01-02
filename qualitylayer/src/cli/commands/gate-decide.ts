// `qualitylayer gate decide approve | changes "<remark>" [--asked "<the person's words>"]`.

import { requestStage, taskRequest } from "../../core/factory-runtime/person-request.ts"
import { gateStop, hasFeedback } from "../../core/gate/comment-round.ts"
import * as gate from "../../core/gate/gate.ts"
import { requestUnsaid, sayRequest } from "../../core/gate/unsaid-request.ts"
import { foreignBuildLead } from "../../core/handoff/outside.ts"
import { foreignLeadRefusal } from "../../core/handoff/outside-actions.ts"
import { afterApproval } from "../../core/next/after-approval.ts"
import { planApprovedReply } from "../../core/next-ship.ts"
import { typedAs } from "../../core/run/asked-to-loosen.ts"
import { type Said, whoDecides } from "../../core/run/person-asked.ts"
import { refuse } from "../../core/run/session-caller.ts"
import { picksFromRecord } from "../../core/task/picker-completion.ts"
import { approvesInAgent } from "../../core/task/sides.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { approveLater } from "./gate-decide-later.ts"
import { alreadyDecided } from "./gate-decided.ts"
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
      command: typedAs(["gate", "decide", ...args]),
    })
    if (!theirs.ok) return theirs
  }
  if (
    !remark &&
    (!current || !(await hasFeedback(ctx, task, await gateStop(ctx, task, current.target))))
  ) {
    return err({ code: "bad_args", message: 'usage: qualitylayer gate decide changes "<remark>"' })
  }
  // Already asked for in the picker, without words: these are the words.
  const says = current?.decision === "changes"
  if (says) await sayRequest(ctx, task, remark)
  const recorded = says
    ? ok({ decided: current.decision, target: current.target })
    : await gate.record(ctx, task, "changes", { remark })
  if (!recorded.ok || recorded.data.target !== gate.FINAL) return recorded
  const request = await taskRequest(ctx, task)
  const reply = { ...recorded.data, ...(request === null ? {} : { message: request }) }
  const fixedHere = (await requestStage(ctx, task)) === undefined
  return ok({
    ...reply,
    then_do: fixedHere
      ? "Make the change, then run `qualitylayer done`. Nothing else has to be recorded for it."
      : "qualitylayer next",
  })
}

type Words = { asked: string | undefined; changed?: string | undefined }

const WHAT_CHANGED =
  'They wrote this before the Plan changed. If their message asks for this change and lets you go on after it, and you changed nothing else, add `--changed "<what you changed, in one sentence>"`; the App shows it beside their words. If not, show them the Plan as it is now and ask.'

/**
 * "Make it smaller, then start building": one message asks for a change of the Plan and approves it with that
 * change. It counts while it is the last thing they said; a bare approval covers only what they were shown.
 * Null when no such message stands.
 */
async function approvedAhead(
  ctx: Ctx,
  task: Task,
  current: gate.GateFile | null,
  { asked, changed }: Words,
): Promise<Result<Said | null> | null> {
  if (!asked || current?.target === gate.FINAL || current?.before === undefined) return null
  const what = "approves the Plan"
  const said = await personDecides(ctx, task, {
    quote: asked,
    since: current.before,
    what,
    latest: true,
  })
  if (!said.ok || said.data === null || gate.isApproval(said.data.message)) return null
  return changed?.trim() ? said : refuse(WHAT_CHANGED)
}

/** Only the person approves: at a terminal of their own, or in this chat, in whatever words. */
async function recordApproval(
  ctx: Ctx,
  task: Task,
  current: gate.GateFile | null,
  { asked, changed }: Words,
): Promise<Result<unknown>> {
  const now = await personDecides(ctx, task, {
    quote: asked,
    since: current?.opened ?? Number.NEGATIVE_INFINITY,
    what: `approves ${current?.target === gate.FINAL ? "the change" : "the Plan"}`,
    command: "gate decide approve",
  })
  const early = now.ok ? null : await approvedAhead(ctx, task, current, { asked, changed })
  const said = early ?? now
  if (!said.ok) return said
  const recorded = await gate.record(ctx, task, "approved", {
    ...(said.data === null ? {} : { asked: said.data.message, saidOn: current ?? undefined }),
    ...(early === null || changed === undefined ? {} : { changed }),
  })
  // The Plan's approval: the stop that honours Settings' handover (here, or a fresh session).
  // A person at a terminal of their own is no session that builds: the record is their reply.
  if (said.data === null || !recorded.ok || recorded.data.decision !== "approved") return recorded
  if (recorded.data.target === gate.FINAL)
    return ok({ ...recorded.data, ...(await afterApproval(ctx, task)) })
  const stop = await planApprovedReply(ctx, task)
  return stop === null ? recorded : ok({ ...recorded.data, ...stop })
}

export const approves = ([decision]: readonly string[]): boolean =>
  decision === "approve" || decision === "approved"

/** The value of a flag, and the words without both. */
export function taken(words: string[], flag: string): [string | undefined, string[]] {
  const at = words.indexOf(flag)
  return at < 0
    ? [undefined, words]
    : [words[at + 1] ?? "", words.filter((_, i) => i !== at && i !== at + 1)]
}

export async function decideGateCmd(
  ctx: Ctx,
  task: Task,
  rest: string[],
): Promise<Result<unknown>> {
  // `--asked "<the person's words>"`: the agent records what the person asked for in this chat.
  const [asked, unasked] = taken(rest, "--asked")
  const [changed, args] = taken(unasked, "--changed")
  const approving = approves(args)
  const later = approving && task.stage === "shipped" ? await approveLater(ctx, task, asked) : null
  if (later !== null) return later
  const another = approving && asked ? await approvesAnother(ctx, task, asked) : null
  if (another !== null) return err({ code: "bad_args", message: another })
  const ownStage = await decideOwnStage(ctx, task, args, asked)
  if (ownStage !== null) return ownStage
  if (!approving && args[0] !== "changes")
    return err({
      code: "bad_args",
      message: 'usage: qualitylayer gate decide approve | changes "<remark>"',
    })
  return decideOpenGate(ctx, task, { approving, args, asked, changed })
}

async function decideOpenGate(
  ctx: Ctx,
  task: Task,
  { approving, args, asked, changed }: Words & { approving: boolean; args: string[] },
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
  const unsaid =
    !approving && currentGate?.decision === "changes" && (await requestUnsaid(ctx, task))
  const existing = unsaid ? null : await alreadyDecided(ctx, task, currentGate)
  if (existing !== null) return ok(existing)
  return approving
    ? recordApproval(ctx, task, currentGate, { asked, changed })
    : recordChangesDecision(ctx, task, currentGate, { args, asked, caller })
}
