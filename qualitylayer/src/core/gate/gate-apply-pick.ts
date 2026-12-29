import { type Ctx, ok, type Result } from "../../ctx.ts"
import { withoutRecommendationMarker } from "../../interaction/question-recommendations.ts"
import { clearShipRecord, writeShipRecord } from "../ship/choice.ts"
import { approvesInAgent } from "../task/sides.ts"
import type { Task } from "../task/store.ts"
import { APPROVE, REQUEST_CHANGES } from "./gate-chat.ts"
import { applyItemPick } from "./gate-item-pick.ts"
import { record } from "./gate-record.ts"
import { approvalWouldAskChanges } from "./gate-standing.ts"
import {
  APPROVE_ONLY,
  APPROVE_PULL_REQUEST,
  FINAL,
  type GateFile,
  PLAN_TARGET,
  type RecordOptions,
  same,
} from "./gate-types.ts"

export type GatePickInput = {
  item: string | undefined
  pick: string
  notes?: string
  by: string
  question?: { id: string; number: number; receipt: string }
  /** The Review id the question was asked on, when it names one (an earlier id of this Review). */
  gateId?: string
  /** The labels of the choices of the question being answered, when there is one. */
  choices?: readonly string[]
  /** The answer is the person's own words in the agent's question dialog, none of its choices. */
  typed?: boolean
}

const PLAN_LABELS = ["Approve Plan", "Give feedback", "Show the Plan"]
const approvalLabels = () => [APPROVE, APPROVE_PULL_REQUEST, APPROVE_ONLY, REQUEST_CHANGES]

/** Strips leading/trailing `(Recommended)` markers and flat-option ` — <detail>` suffixes. */
function normalizePickLabel(raw: string): string {
  const clean = withoutRecommendationMarker(raw)
  const sep = clean.indexOf(" — ")
  return (sep >= 0 ? clean.slice(0, sep) : clean).trim()
}

const samePick = (pick: string, expected: string): boolean =>
  same(normalizePickLabel(pick), expected)

function offersApprovalChoice(gate: GateFile, choices: readonly string[] | undefined): boolean {
  if (gate.target === FINAL || choices === undefined) return true
  return choices.some((label) => approvalLabels().some((own) => samePick(label, own)))
}

async function applyAgentPlanPick(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  input: GatePickInput,
): Promise<Result<"recorded" | "refused">> {
  const { pick } = input
  if (samePick(pick, "Give feedback") || samePick(pick, "Show the Plan")) return ok("recorded")
  const approved = samePick(pick, "Approve Plan")
  const recorded = await record(ctx, task, approved ? "approved" : "changes", {
    by: input.by,
    gateId: gate.id ?? String(gate.opened),
    carryAnswers: true,
    ...(approved ? {} : { remark: pick }),
    ...(input.question
      ? { origin: { kind: "question" as const, ...input.question, action: pick } }
      : {}),
  })
  return recorded.ok ? ok("recorded") : recorded
}

function approvalPickRecordOptions(
  gate: GateFile,
  input: GatePickInput,
  flags: { approved: boolean; withPullRequest: boolean; only: boolean },
): RecordOptions {
  const { pick } = input
  const words = samePick(pick, REQUEST_CHANGES)
    ? (input.notes ??
      "The user chose Request changes without saying what to change: ask them, then revise.")
    : pick
  const ship =
    flags.approved && gate.target === FINAL && (flags.withPullRequest || flags.only)
      ? flags.withPullRequest
        ? ("pull-request" as const)
        : ("only" as const)
      : undefined
  return {
    by: input.by,
    gateId: (flags.approved ? input.gateId : undefined) ?? gate.id ?? String(gate.opened),
    revision: gate.revision,
    ...(input.question
      ? { origin: { kind: "question" as const, ...input.question, action: pick } }
      : {}),
    carryAnswers: true,
    ...(ship !== undefined ? { ship } : {}),
    ...(flags.approved ? {} : { remark: words }),
  }
}

async function writePickShipRecord(ctx: Ctx, task: Task, only: boolean, by: string): Promise<void> {
  if (only) {
    await writeShipRecord(ctx, task, { choice: "only" })
    return
  }
  await writeShipRecord(
    ctx,
    task,
    by === "cockpit" ? { choice: "pull-request", state: "opening" } : { choice: "pull-request" },
  )
}

async function applyApprovalPick(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  input: GatePickInput,
): Promise<Result<"recorded" | "refused">> {
  const withPullRequest = samePick(input.pick, APPROVE_PULL_REQUEST)
  const only = samePick(input.pick, APPROVE_ONLY) || samePick(input.pick, APPROVE)
  const approved = withPullRequest || only
  const shipping = approved && gate.target === FINAL && !(await approvalWouldAskChanges(ctx, task))
  if (shipping) await writePickShipRecord(ctx, task, only, input.by)
  const options = approvalPickRecordOptions(gate, input, { approved, withPullRequest, only })
  const recorded = await record(ctx, task, approved ? "approved" : "changes", options)
  if (shipping && (!recorded.ok || recorded.data.decision !== "approved"))
    await clearShipRecord(ctx, task)
  return recorded.ok ? ok("recorded") : recorded
}

/**
 * The person's answer to one question of a gate's review, wherever they gave it (the App's card,
 * or the agent's picker): on a decision it is their answer to that item, on a confirmation their
 * attestation, and on the approval question the gate's decision. `refused` when the answer does
 * not fit the question (words instead of Confirmed), and for anything but QualityLayer's own choices at
 * an approval in the agent's chat: the agent reads what it means (`gate decide … --asked`). An error when the
 * gate refuses the decision.
 */
export async function applyGatePick(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  input: GatePickInput,
): Promise<Result<"recorded" | "refused">> {
  if (input.item !== undefined) return applyItemPick(ctx, task, gate, input)
  const planInAgent = approvesInAgent(task) && gate.target === PLAN_TARGET
  if (!planInAgent && !offersApprovalChoice(gate, input.choices)) return ok("recorded")
  const offered = planInAgent ? PLAN_LABELS : approvalLabels()
  const worded = input.typed || !offered.some((label) => samePick(input.pick, label))
  if (input.by === "chat" && worded) return ok("refused")
  return planInAgent
    ? applyAgentPlanPick(ctx, task, gate, input)
    : applyApprovalPick(ctx, task, gate, input)
}
