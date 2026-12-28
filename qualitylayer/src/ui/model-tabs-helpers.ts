import { FLOW_STEPS, type FlowStepId, flowStepOf } from "../core/flow.ts"
import { shellStatus } from "../core/interaction-shell/status.ts"
import { stoppedByPerson } from "../core/run/contracts.ts"
import { agentsHold, drawsPage } from "../core/stop/drawing.ts"
import type { TurnSnapshot } from "../interaction/contracts.ts"
import type { TaskDetail } from "./api.ts"
import { PLAN_GATES, pendingGate, personVerify, stepIndex, verifyModeOf } from "./model-core.ts"
import type { StageTab, TabTone } from "./model-tabs.ts"
import { docWords, environmentBlockedChecks } from "./model-views.ts"

const GATE_STAGE_WORD: Record<string, string> = Object.fromEntries(
  PLAN_GATES.map((name) => [name, "plan"]),
)

export type Additions = {
  stage: string
  from: string
  count: number
  docs: { name: string; words: string; count: number; anchor: string }[]
}

export function additionsOf(task: TaskDetail): Additions | null {
  const pending = pendingGate(task)
  const stage = pending !== null ? GATE_STAGE_WORD[pending] : undefined
  if (pending === null || stage === undefined) return null
  const docs = task.docs.flatMap((d) => {
    const found = (d.added ?? []).map((a, i) => ({ stage: a.stage, n: i + 1 }))
    const mine = found.filter((a) => a.stage === stage)
    const first = mine[0]
    return d.name === pending || first === undefined
      ? []
      : [
          {
            name: d.name,
            words: docWords(d.name) ?? d.label,
            count: mine.length,
            anchor: `added-${first.n}`,
          },
        ]
  })
  const count = docs.reduce((sum, d) => sum + d.count, 0)
  return count > 0 ? { stage, from: docWords(pending) ?? pending, count, docs } : null
}

export function verifyState(task: TaskDetail): string {
  const mode = verifyModeOf(task)
  if (mode === null || personVerify(task)) return ""
  const list = task.checklist
  if (list === null || list === undefined) return "checking"
  if (environmentBlockedChecks(list)) return `blocked ${list.failed}`
  if (mode === "fixing" && list.failed > 0) return `fixing ${list.failed}`
  return `${list.passed}/${list.total}`
}

export function makeStageTab(opts: {
  step: FlowStepId
  key: string
  label: string
  state: string
  tone: TabTone
  enabled: boolean
  title: string
  added?: number
}): StageTab {
  const { step, key, label, state, tone, enabled, title, added = 0 } = opts
  const caption = FLOW_STEPS[stepIndex(step)]?.caption ?? ""
  return {
    key,
    step,
    label,
    state,
    tone,
    enabled,
    added,
    sentence: enabled
      ? ""
      : tone === "live"
        ? "Being written. It opens here with the first draft."
        : caption,
    title: enabled
      ? title
      : tone === "live"
        ? "Being written: opens with the first draft"
        : `Not reached yet. ${caption}`.trim(),
  }
}

export function questionWaitingFor(
  task: TaskDetail,
  step: FlowStepId,
  turn?: TurnSnapshot | null,
): boolean {
  if (flowStepOf(task.stage) !== step) return false
  const human = (question: NonNullable<TaskDetail["question"]>) =>
    !(question.gate && !question.item)
  if (turn) return (!turn.batch?.step || turn.batch.step === step) && turn.questions.some(human)
  if (task.batch) {
    return (
      (!task.batch.step || task.batch.step === step) &&
      task.batch.members.some((member) => member.answer === undefined)
    )
  }
  return (
    Boolean(task.question && human(task.question)) &&
    !task.answeredQuestions?.some((answer) => answer.id === task.question?.id && !answer.reopened)
  )
}

export function verifyNote(
  task: TaskDetail,
): Pick<StageTab, "note" | "title"> | Record<string, never> {
  const life = task.stage === "shipped" ? task.pullRequest : undefined
  if (life === undefined) return {}
  const number = life.number !== null ? ` #${life.number}` : ""
  if (life.state === "merged")
    return { note: "merged", title: `Approved · pull request${number} merged` }
  if (life.state === "closed")
    return { note: "closed", title: `Approved · pull request${number} closed without a merge` }
  return { note: "pull request open", title: `Approved · pull request${number} open` }
}

/** The agent stopped before its stage was finished, and not because the person asked it to. */
function stoppedEarly(task: TaskDetail, now: number): boolean {
  if (task.archived || task.stage === "shipped" || task.stage === "abandoned") return false
  return shellStatus(task, now).state === "stopped" && !stoppedByPerson(task.stopped)
}

/** The stage the task is in now. */
const isNow = (task: TaskDetail, { step, stageId, executing }: StageTab) =>
  stageId === undefined ? step === flowStepOf(task.stage) : executing === true

/** The tabs with what the agent changes about them: the open stop is still its work, its plan limit holds
 *  it, or it stopped. */
export function tabsOfAgent(task: TaskDetail, tabs: StageTab[], now: number): StageTab[] {
  if (stoppedEarly(task, now))
    return tabs.map((t) =>
      isNow(task, t) && t.tone !== "you" ? { ...t, tone: "bad", state: "stopped" } : t,
    )
  if (agentsHold(task, now)) {
    const state = drawsPage(task, now) ? "drawing" : "rechecking"
    return tabs.map((t) => (t.tone === "you" ? { ...t, tone: "live", state } : t))
  }
  if (task.live?.signals?.limit == null) return tabs
  // It has begun and goes on by itself: half filled and calm, never the ring of a stage still ahead.
  return tabs.map((t) =>
    t.tone === "live" || (t.tone === "todo" && isNow(task, t))
      ? { ...t, tone: "you", state: "usage limit" }
      : t,
  )
}
