// `qualitylayer gate decide approve | changes "<remark>" [--asked "<the person's words>"]`.

import { taskRequest } from "../../core/factory-runtime/person-request.ts"
import { gateStop, hasFeedback } from "../../core/gate/comment-round.ts"
import * as gate from "../../core/gate/gate.ts"
import { foreignBuildLead } from "../../core/handoff/outside.ts"
import { foreignLeadRefusal } from "../../core/handoff/outside-actions.ts"
import { planApprovedReply } from "../../core/next-ship.ts"
import { whoDecides } from "../../core/run/person-asked.ts"
import { picksFromRecord } from "../../core/task/picker-completion.ts"
import {
  ASK_REFUSAL,
  approvalAsked,
  approves,
  NOT_AN_APPROVAL,
  NOT_THEIRS,
  responseAsked,
} from "../../core/task/prompts.ts"
import { approvesInAgent } from "../../core/task/sides.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { decideOwnStage } from "./stage-decide.ts"

type Caller = ReturnType<typeof whoDecides>
/** Only the person at a terminal of their own is no session. */
const isPerson = (caller: Caller): boolean => caller.ok && caller.data === null

async function alreadyDecidedReply(
  ctx: Ctx,
  task: Task,
  currentGate: Awaited<ReturnType<typeof gate.readGate>>,
): Promise<Result<unknown> | null> {
  if (currentGate === null || currentGate.decision === "pending") return null
  // A request for changes may have sent the task back from Verify already.
  const sentBack = currentGate.decision === "changes" && task.stage === "implement"
  const stageMatchesTarget =
    (currentGate.target === "final" &&
      (task.stage === "verify" || task.stage === "shipped" || sentBack)) ||
    (currentGate.target !== "final" && (task.stage === "plan" || task.stage === "implement"))
  if (currentGate.settled === true && !stageMatchesTarget) return null
  if (currentGate.settled !== true) {
    await gate.settle(ctx, task, currentGate)
  }
  const subject = currentGate.target === "final" ? "The change" : "The Plan"
  const verb = currentGate.decision === "approved" ? "approved" : "answered"
  const where = currentGate.by === "cockpit" ? " in the App" : ""
  return ok(
    gate.withFollowUpCommand(
      {
        decided: currentGate.decision,
        message: `${subject} is already ${verb}${where}. Run \`qualitylayer next\` to continue.`,
        already: true,
      },
      "qualitylayer next",
    ),
  )
}

async function verifyAskedWords(
  ctx: Ctx,
  task: Task,
  currentGate: Awaited<ReturnType<typeof gate.readGate>>,
  options: { approving: boolean; asked: string | undefined; caller: Caller },
): Promise<Result<boolean>> {
  const { approving, asked, caller } = options
  if (asked !== undefined && !caller.ok) return caller
  const atTerminal = isPerson(caller)
  const session = caller.ok ? (caller.data?.session ?? null) : null
  const after = currentGate?.opened ?? Number.NEGATIVE_INFINITY
  // The final gate counts typed approvals from when the App showed it (see approvalFloor).
  const floor =
    approving && currentGate !== null ? await gate.approvalFloor(ctx, task, currentGate) : after
  const theirs =
    asked !== undefined &&
    (approving
      ? await approvalAsked(ctx, task, session, asked, floor)
      : await responseAsked(ctx, task, session, asked, after))
  if (asked !== undefined && !theirs && !atTerminal) {
    const notApproved = approves(asked) ? ASK_REFUSAL : NOT_AN_APPROVAL
    const refusal = approving ? notApproved : NOT_THEIRS
    const message = floor === Number.POSITIVE_INFINITY ? gate.NOT_SHOWN_YET : refusal
    return err({ code: "bad_args", message })
  }
  return ok(theirs)
}

async function recordChangesDecision(
  ctx: Ctx,
  task: Task,
  current: gate.GateFile | null,
  input: { args: string[]; caller: Caller; asked?: string },
): Promise<Result<unknown>> {
  const { args, caller, asked: words } = input
  const remark = args.slice(1).join(" ").trim()
  const after = current?.opened ?? Number.NEGATIVE_INFINITY
  if (approvesInAgent(task) && !isPerson(caller)) {
    if (!caller.ok) return caller
    if (
      !(await responseAsked(
        ctx,
        task,
        caller.data?.session ?? null,
        remark || (words ?? ""),
        after,
      ))
    )
      return err({ code: "bad_args", message: NOT_THEIRS })
  }
  if (
    !remark &&
    (!current || !(await hasFeedback(ctx, task, await gateStop(ctx, task, current.target))))
  ) {
    return err({ code: "bad_args", message: 'usage: qualitylayer gate decide changes "<remark>"' })
  }
  const recorded = await gate.record(ctx, task, "changes", { remark })
  if (!recorded.ok || recorded.data.target !== gate.FINAL) return recorded
  const asked = await taskRequest(ctx, task)
  const reply = { ...recorded.data, ...(asked === null ? {} : { message: asked }) }
  return ok(gate.withFollowUpCommand(reply, "qualitylayer next"))
}

async function recordApproval(
  ctx: Ctx,
  task: Task,
  input: { theirs: boolean; asked: string | undefined; atTerminal: boolean },
): Promise<Result<unknown>> {
  const { theirs, asked, atTerminal } = input
  // Only a person at a terminal of their own may approve from here, or the agent when the
  // person asked for it in this chat, in their own words.
  if (!atTerminal && !theirs) {
    return err({
      code: "bad_args",
      message:
        "Only a person approves a gate. Approve in the QualityLayer App, or type approve in this chat.",
    })
  }
  const recorded = await gate.record(ctx, task, "approved", {
    ...(theirs && asked !== undefined ? { asked } : {}),
  })
  // The Plan's approval: the stop that honours Settings' handover (here, or a fresh session).
  // A person at a terminal of their own is no session that builds: the record is their reply.
  if (
    atTerminal ||
    !recorded.ok ||
    recorded.data.target === gate.FINAL ||
    recorded.data.decision !== "approved"
  )
    return recorded
  const stop = await planApprovedReply(ctx, task)
  return stop === null ? recorded : ok({ ...recorded.data, ...stop })
}

async function applyGateDecision(
  ctx: Ctx,
  task: Task,
  currentGate: Awaited<ReturnType<typeof gate.readGate>>,
  input: { args: string[]; asked: string | undefined; caller: Caller },
): Promise<Result<unknown>> {
  const { args, asked, caller } = input
  const decision = args[0]
  const approving = decision === "approve" || decision === "approved"
  const verified = await verifyAskedWords(ctx, task, currentGate, { approving, asked, caller })
  if (!verified.ok) return verified
  if (approving) {
    const atTerminal = isPerson(caller)
    return recordApproval(ctx, task, { theirs: verified.data, asked, atTerminal })
  }
  if (decision === "changes") {
    return recordChangesDecision(ctx, task, currentGate, input)
  }
  return err({
    code: "bad_args",
    message: 'usage: qualitylayer gate decide approve | changes "<remark>"',
  })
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
  const ownStage = await decideOwnStage(ctx, task, args, asked)
  if (ownStage !== null) return ownStage
  const caller = whoDecides(ctx, "decides a gate")
  const atTerminal = isPerson(caller)
  // The build's gates, up to the final Review, are its lead session's: a planner whose build
  // another session took is finished and settles nothing, whatever the person typed in it. A
  // person at a terminal of their own is no session.
  const foreign = atTerminal ? null : await foreignBuildLead(ctx, task)
  if (foreign !== null) return foreignLeadRefusal(foreign.message, task.slug)
  // The person's pick of the gate's question in this session's own picker, read from the
  // agent's record, approves as their typed words do; the agent's own words never do.
  if (!atTerminal && (decision === "approve" || decision === "approved"))
    await picksFromRecord(ctx, task)
  const currentGate = await gate.readGate(ctx, task)
  const existing = await alreadyDecidedReply(ctx, task, currentGate)
  if (existing !== null) return existing
  return applyGateDecision(ctx, task, currentGate, { args, asked, caller })
}
