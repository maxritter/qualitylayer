import type { Ctx } from "../../ctx.ts"
import { pendingRunApproval } from "../conversation/approvals.ts"
import { folderDoc } from "../docs/names.ts"
import { HELPER_FRESH_MS } from "../estimate.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { stageBlocked, stageGateHold } from "../factory-runtime/stage-hold.ts"
import { isAutonomousBuildStage } from "../flow.ts"
import type { GateFile } from "../gate/gate.ts"
import type { Activity } from "../helpers.ts"
import { openNeeds, type readNeeds } from "../need/need.ts"
import { taskHelperWait } from "../run/helper-wait.ts"
import { listRuns, readRun } from "../run/registry.ts"
import { pageDue } from "../stop/page-due.ts"
import type { openQuestion } from "../task/question.ts"
import type { Session, Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"

type RunRecord = ReturnType<typeof listRuns>[number]

export type WaitingOn = {
  kind: "person" | "agent" | "helper" | "none" | "unknown"
  reason:
    | "plan_approval"
    | "build_start"
    /** A factory's own stage waits at its gate (Bugfix's Reproduce), or used up its fix rounds. */
    | "stage_decision"
    | "final_review"
    | "question"
    | "prerequisite"
    | "agent_permission"
    | "review"
    | "helper_running"
    | "helper_queued"
    | "working"
    | "continuation"
    | "workflow_complete"
    | "archived"
    | "stopped"
    | "no_current_activity"
  since: number | null
}

type OpenQuestion = Awaited<ReturnType<typeof openQuestion>>
type NeedsList = Awaited<ReturnType<typeof readNeeds>>

const waiting = (
  kind: WaitingOn["kind"],
  reason: WaitingOn["reason"],
  since: number | null = null,
): WaitingOn => ({ kind, reason, since })

function runTaskId(run: RunRecord): string | undefined {
  if (run.task !== undefined) return run.task
  return run.purpose.kind === "task" ? run.purpose.task : undefined
}

function isSameLivePermissionRun(
  current: RunRecord | null,
  run: RunRecord,
  taskId: string,
  runtimeDir: string,
): current is RunRecord {
  if (current?.terminalPrompt !== "permission") return false
  if (current.status !== "running" && current.status !== "starting") return false
  const sameRun =
    current.generation === run.generation && current.nativeSession === run.nativeSession
  return sameRun && runTaskId(current) === taskId && current.taskRuntimeDir === runtimeDir
}

async function gateOrQuestionWait(
  ctx: Ctx,
  task: Task,
  gate: GateFile | null,
  question: OpenQuestion,
): Promise<WaitingOn | null> {
  if (question && (!question.gate || question.item))
    return waiting("person", "question", question.asked)
  // A gate left pending while the agents have the task waits for nobody yet: the App's Needs you
  // reads it the same way (ui/model.ts, needsYou).
  if (
    gate?.decision === "pending" &&
    !isAutonomousBuildStage(task.stage, (await readVerifyMode(ctx, task)) ?? undefined)
  ) {
    if (gate.waitsFor) return waiting("agent", "review", gate.opened)
    return waiting(
      "person",
      gate.target === folderDoc("plan") ? "plan_approval" : "final_review",
      gate.opened,
    )
  }
  return question ? waiting("person", "question", question.asked) : null
}

async function permissionWait(ctx: Ctx, task: Task): Promise<WaitingOn | null> {
  const taskId = `${task.repoId}~${task.slug}`
  for (const run of listRuns(ctx.home)) {
    if (runTaskId(run) !== taskId || run.taskRuntimeDir !== task.runtimeDir) continue
    const request = await pendingRunApproval(ctx, run)
    if (request) return waiting("person", "agent_permission", Date.parse(request.createdAt))
    const current = readRun(ctx.home, run.id)
    if (isSameLivePermissionRun(current, run, taskId, task.runtimeDir)) {
      const since = Date.parse(current.waitSince ?? current.updatedAt)
      return waiting("person", "agent_permission", Number.isFinite(since) ? since : null)
    }
  }
  return null
}

async function activityWait(
  ctx: Ctx,
  task: Task,
  activities: Activity[],
): Promise<WaitingOn | null> {
  const helperWait = await taskHelperWait(ctx, task)
  if (helperWait) return waiting("helper", "helper_running", helperWait.startedAt)
  const running = activities.find(
    (one) =>
      one.state === "running" &&
      (one.kind === "review" || (one.at !== null && ctx.clock.now() - one.at < HELPER_FRESH_MS)),
  )
  if (running) {
    return waiting(
      running.kind === "helper" ? "helper" : "agent",
      running.kind === "helper" ? "helper_running" : "review",
      running.started ?? running.at,
    )
  }
  const queued = activities.find((one) => one.kind === "helper" && one.state === "queued")
  return queued ? waiting("helper", "helper_queued", queued.started) : null
}

function sessionWait(ctx: Ctx, session: Session | null): WaitingOn | null {
  if (!session) return null
  const age = ctx.clock.now() - session.heartbeat
  if (age < 0 || age >= 90_000) return null
  return waiting("agent", session.state === "busy" ? "working" : "continuation", session.since)
}

async function buildPrerequisiteWait(
  ctx: Ctx,
  task: Task,
  needs: NeedsList,
  awaitingBuildStart: (ctx: Ctx, task: Task) => Promise<boolean>,
): Promise<WaitingOn | null> {
  if (task.stage === "abandoned") return waiting("none", "stopped")
  if (task.stage === "shipped") return null
  if (task.layout === "factory-v1") {
    const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
    if (stageGateHold(run) ?? stageBlocked(run))
      return waiting("person", "stage_decision", run?.updatedAt ?? null)
  }
  if (await awaitingBuildStart(ctx, task)) return waiting("person", "build_start")
  const need = openNeeds(needs).find((one) => one.waiting !== null)
  return need ? waiting("person", "prerequisite", need.waiting) : null
}

export async function resolveWaitingOn(params: {
  ctx: Ctx
  task: Task
  archived: boolean
  gate: GateFile | null
  question: OpenQuestion
  needs: NeedsList
  session: Session | null
  activities: Activity[]
  awaitingBuildStart: (ctx: Ctx, task: Task) => Promise<boolean>
}): Promise<WaitingOn> {
  const { ctx, task, archived, gate, question, needs, session, activities, awaitingBuildStart } =
    params
  if (archived) return waiting("none", "archived")
  if (question === null && openNeeds(needs).length === 0) {
    const due = await pageDue(ctx, task, session)
    if (due) return (await permissionWait(ctx, task)) ?? waiting("agent", "working", due.since)
  }
  const pre =
    (await gateOrQuestionWait(ctx, task, gate, question)) ??
    (await buildPrerequisiteWait(ctx, task, needs, awaitingBuildStart)) ??
    (await permissionWait(ctx, task))
  if (pre) return pre
  if (task.stage === "shipped") return waiting("none", "workflow_complete")
  return (
    (await activityWait(ctx, task, activities)) ??
    sessionWait(ctx, session) ??
    waiting("unknown", "no_current_activity")
  )
}
