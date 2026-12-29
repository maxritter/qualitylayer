// Where a task's gate mode skips the Plan's approval: the opened Plan is approved at once, or its reply
// says what it waits for, and who builds next.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { noteBuilder } from "../done/build.ts"
import { taskConfig } from "../factory/task-settings.ts"
import { type GateMode, skipsPlanGate } from "../flow.ts"
import { approvedHandover } from "../next/implement.ts"
import { planApprovedReply } from "../next-ship.ts"
import { managed } from "../run/bind.ts"
import { isPlanningRunRecord } from "../run/promote-build.ts"
import { updateRun } from "../run/registry.ts"
import { approvesInAgent, asksInAgent } from "../task/sides.ts"
import { appendEvent, loadTask, type Task } from "../task/store.ts"
import {
  OPEN_PLAN_DECISIONS,
  OPEN_PLAN_QUESTIONS,
  validateApprovalGuards,
} from "./gate-record-guards.ts"
import { settle } from "./gate-settle.ts"
import { type GateFile, type OpenResult, PLAN_TARGET, readGate, writeGate } from "./gate-types.ts"
import { lockPath } from "./lock.ts"
import { GATE_WAIT, outsideApp } from "./outside-wait.ts"

type AutoApproval =
  | { gate: GateFile; gateMode: GateMode; revision?: string | undefined }
  | { blocked: string; gateMode: GateMode }

async function eligibleAutoApproveGate(
  ctx: Ctx,
  task: Task,
  result: Result<OpenResult>,
): Promise<AutoApproval | null> {
  if (!result.ok || result.data.target !== PLAN_TARGET) return null
  const gateMode = result.data.gateMode ?? task.gateMode ?? (await readConfig(ctx)).gateMode
  if (!skipsPlanGate(gateMode)) return null
  const gate = await readGate(ctx, task)
  const ready =
    gate !== null &&
    gate.target === PLAN_TARGET &&
    gate.decision === "pending" &&
    gate.waitsFor === undefined
  if (!ready) return null
  const guards = await validateApprovalGuards(ctx, task, gate, {})
  return guards.ok
    ? { gate, gateMode, revision: guards.data }
    : { blocked: guards.error.message, gateMode }
}

/**
 * The move while the person's answers block the auto-approval: wait for them, not reopen the gate.
 * A session the App runs, or one whose blocker is asked in its chat, ends its turn and hears the
 * answers; one outside the App waits with a command that returns when they come. Null for a
 * blocker that is the agent's own work.
 */
function personWait(
  ctx: Ctx,
  task: Task,
  blocked: string,
): Pick<OpenResult, "then_do" | "wait"> | null {
  if (blocked !== OPEN_PLAN_QUESTIONS && blocked !== OPEN_PLAN_DECISIONS) return null
  // Questions are answered on the questions' side, the Plan's decisions on the approvals' side.
  const inChat = blocked === OPEN_PLAN_QUESTIONS ? asksInAgent(task) : approvesInAgent(task)
  // An answered question comes back to the session; the Plan's decisions are settled with the
  // person's approval, and that approval is what wakes it.
  const back =
    blocked === OPEN_PLAN_QUESTIONS
      ? "their answers come back to this session"
      : "they settle the Plan's decisions and approve it, and the approval comes back to this session"
  if (!outsideApp(ctx, task) || inChat)
    return { then_do: `End your turn while the person answers; ${back}.` }
  const wait = blocked === OPEN_PLAN_QUESTIONS ? "qualitylayer question poll --wait" : GATE_WAIT
  return { wait, then_do: `${wait} --json` }
}

/** What blocks the auto-approval, the move while it does, and the command that approves after. */
function blockedAutoApproval(
  ctx: Ctx,
  task: Task,
  data: OpenResult,
  blocked: string,
  gateMode: GateMode,
): OpenResult {
  const rerun = `Once that is settled, run \`qualitylayer gate open plan\` again to auto-approve (${gateMode} mode).`
  // A named move (a late answer to fold in, a review question) stays the next step.
  if (data.then_do !== "qualitylayer next") return { ...data, message: `${data.message} ${rerun}` }
  const person = personWait(ctx, task, blocked)
  return person !== null
    ? { ...data, message: `Auto-approval waits for the person: ${blocked} ${rerun}`, ...person }
    : {
        ...data,
        message: `Auto-approval waits: ${blocked} ${rerun}`,
        then_do: "qualitylayer gate open plan",
      }
}

/**
 * The auto-approved Plan goes through the handover an approval in the App takes. Under Settings'
 * fresh handover, an App planner is handed over at its turn's end (the App starts the build with
 * Build defaults), and any other session gets the approved Plan's reply, as `gate wait` gives it;
 * otherwise this session builds.
 */
async function autoApprovedReply(
  ctx: Ctx,
  task: Task,
  approved: GateFile,
  gateMode: GateMode,
): Promise<OpenResult> {
  const base = {
    gateId: approved.id ?? String(approved.opened),
    target: approved.target,
    opened: approved.opened,
    autoApproved: true as const,
    gateMode,
    chat_review: [],
  }
  const here: OpenResult = {
    ...base,
    message: `Approved at once, as the person set it (${gateMode}). Build it now; \`qualitylayer done\` when it is finished.`,
    then_do: "qualitylayer done",
  }
  // The same handover the stop guard reads, so the reply and the guard agree on who builds.
  if (approvedHandover(approved, await taskConfig(ctx, task)) === "continue") {
    const now = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
    if (now !== null) await noteBuilder(ctx, now)
    return here
  }
  const run = managed(ctx)
  if (run !== null && run.status === "running" && isPlanningRunRecord(run)) {
    try {
      updateRun(ctx.home, run.id, run.generation, {
        pendingHandover: {
          mode: "fresh",
          task: `${task.repoId}~${task.slug}`,
          ...(approved.id ? { gateId: approved.id } : {}),
          requestedAt: new Date(ctx.clock.now()).toISOString(),
        },
      })
      const handover =
        "A fresh session builds it, as the person set it: end your turn now, and QualityLayer starts the build."
      return {
        ...base,
        message: `Approved at once (${gateMode}). ${handover}`,
        then_do: handover,
      }
    } catch {
      // The run moved on (a new generation): the approved Plan's reply below.
    }
  }
  // Any other session (outside the App, or one no running App planner names) hears the approved
  // Plan's reply, as `gate wait` gives it: a fresh session's prompt, or build here.
  const stop = await planApprovedReply(ctx, task)
  if (stop === null) return here
  const said = (value: unknown, fallback: string) => (typeof value === "string" ? value : fallback)
  return {
    ...stop,
    ...base,
    message: said(stop.message, here.message),
    then_do: said(stop.then_do, here.then_do),
  }
}

export async function tryAutoApprovePlanGate(
  ctx: Ctx,
  task: Task,
  result: Result<OpenResult>,
): Promise<Result<OpenResult>> {
  const eligible = await eligibleAutoApproveGate(ctx, task, result)
  if (!eligible || !result.ok) return result
  if ("blocked" in eligible)
    return ok(blockedAutoApproval(ctx, task, result.data, eligible.blocked, eligible.gateMode))
  const { gate, gateMode, revision } = eligible
  const approved: GateFile = {
    ...gate,
    decision: "approved",
    decided: ctx.clock.now(),
    by: "auto-mode",
    revision: revision ?? gate.revision,
  }
  await ctx.fs.withLock(lockPath(task), async () => {
    await writeGate(ctx, task, approved)
    await appendEvent(ctx, task, { event: "plan_auto_approved", gateMode })
  })
  const settled = await settle(ctx, task, approved)
  return settled.ok ? ok(await autoApprovedReply(ctx, task, approved, gateMode)) : result
}
