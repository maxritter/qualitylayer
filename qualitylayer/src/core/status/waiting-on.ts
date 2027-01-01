import type { Ctx } from "../../ctx.ts"
import { folderDoc } from "../docs/names.ts"
import { buildWaits } from "../done/build.ts"
import { HELPER_FRESH_MS } from "../estimate.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { ownStageActive, stageBlocked, stageGateHold } from "../factory-runtime/stage-hold.ts"
import { isAutonomousBuildStage } from "../flow.ts"
import type { GateFile } from "../gate/gate.ts"
import type { Activity } from "../helpers.ts"
import { openNeeds, type readNeeds } from "../need/need.ts"
import { taskHelperWait } from "../run/helper-wait.ts"
import { pageDue, recheckRuns } from "../stop/page-due.ts"
import type { openQuestion } from "../task/question.ts"
import { readSession, type Session, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { permissionAsked } from "./permission-wait.ts"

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

async function agentsHaveIt(ctx: Ctx, task: Task, session: Session | null): Promise<boolean> {
  const mode = (await readVerifyMode(ctx, task)) ?? undefined
  if (mode === "rechecking" || mode === "yours") return recheckRuns(ctx, task, session)
  return isAutonomousBuildStage(task.stage, mode)
}

/** The open stop is still the agents': they check the change or draw its page, and call nobody yet. */
export async function agentsHold(ctx: Ctx, task: Task): Promise<boolean> {
  const session = await readSession(ctx, task)
  return (await agentsHaveIt(ctx, task, session)) || (await pageDue(ctx, task, session)) !== null
}

async function gateOrQuestionWait(
  ctx: Ctx,
  task: Task,
  gate: GateFile | null,
  question: OpenQuestion,
  session: Session | null,
): Promise<WaitingOn | null> {
  if (question && (!question.gate || question.item))
    return waiting("person", "question", question.asked)
  // A gate left pending while the agents have the task waits for nobody yet: the App's Needs you
  // reads it the same way (ui/model.ts, needsYou).
  if (gate?.decision === "pending" && !(await agentsHaveIt(ctx, task, session))) {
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
  const asked = await permissionAsked(ctx, task)
  return asked && waiting("person", "agent_permission", asked.since)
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

/** The stage itself waits for the person: for the decision of a factory's own stage, or for a build nobody took. */
export async function stageWait(ctx: Ctx, task: Task): Promise<WaitingOn | null> {
  const run =
    task.layout === "factory-v1"
      ? await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
      : null
  if (stageGateHold(run) ?? stageBlocked(run))
    return waiting("person", "stage_decision", run?.updatedAt ?? null)
  const builds = task.stage === "implement" && !ownStageActive(run)
  return builds && (await buildWaits(ctx, task)) ? waiting("person", "build_start") : null
}

async function prerequisiteWait(ctx: Ctx, task: Task, needs: NeedsList): Promise<WaitingOn | null> {
  if (task.stage === "abandoned") return waiting("none", "stopped")
  if (task.stage === "shipped") return null
  const stage = await stageWait(ctx, task)
  if (stage !== null) return stage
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
}): Promise<WaitingOn> {
  const { ctx, task, archived, gate, question, needs, session, activities } = params
  if (archived) return waiting("none", "archived")
  if (question === null && openNeeds(needs).length === 0) {
    const due = await pageDue(ctx, task, session)
    if (due) return (await permissionWait(ctx, task)) ?? waiting("agent", "working", due.since)
  }
  const pre =
    (await gateOrQuestionWait(ctx, task, gate, question, session)) ??
    (await prerequisiteWait(ctx, task, needs)) ??
    (await permissionWait(ctx, task))
  if (pre) return pre
  if (task.stage === "shipped") return waiting("none", "workflow_complete")
  return (
    (await activityWait(ctx, task, activities)) ??
    sessionWait(ctx, session) ??
    waiting("unknown", "no_current_activity")
  )
}
