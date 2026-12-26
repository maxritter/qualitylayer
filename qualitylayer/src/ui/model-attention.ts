import { type FlowStepId, flowStepOf } from "../core/flow.ts"
import { questionsBeforeApproval } from "../core/interaction-shell/attention.ts"
import { agentIdOf, asksInChat, liveRow, shellStatus } from "../core/interaction-shell/status.ts"
import { livenessOf } from "../core/live/liveness.ts"
import type { TaskSummary } from "./api.ts"
import type { Route } from "./hooks.ts"
import { stepView } from "./model-core.ts"
import { groupTasks } from "./model-lists.ts"
import { homeNeeds, type NeedsGroup } from "./model-notices.ts"
import { finalApproved } from "./shell/lines.ts"
import { type ShellGroups, shellGroups } from "./shell/model.ts"

export type ForYouItem = {
  key: string
  kind: "turn" | "task"
  task: string
  title: string
  step: FlowStepId
  since: number
  action: { label: string; route: Route }
  own: { task: TaskSummary; group: NeedsGroup | undefined }
  agentIssue?: { run: string; generation: number; reason: string; stopped?: "early" | "asked" }
  focus?: string
}

function attentionStep(task: TaskSummary, group: NeedsGroup | undefined): FlowStepId {
  return (
    group?.items[0]?.step ??
    (task.action === "final"
      ? "verify"
      : task.action === "implement"
        ? "implement"
        : (flowStepOf(task.stage) ?? "plan"))
  )
}

function attentionTarget(task: TaskSummary, step: FlowStepId): Route {
  const file = task.files.find((file) => file.role === step && file.exists)
  const factoryStage = task.factory?.stageId
  return {
    view: "task",
    id: task.id,
    doc: step === "plan" ? (file?.name ?? null) : stepView(task, step),
    ...(factoryStage !== undefined ? { stageId: factoryStage } : {}),
  }
}

/** A plan, a finished change or a factory's own stage waits for the person's decision. */
function reviewWaits(task: TaskSummary): boolean {
  if ((task.action === "review" || task.action === "final") && !task.gate?.locked) return true
  return Boolean(task.factory?.gate)
}

function attentionLabel(task: TaskSummary, now: number): string {
  if (questionsBeforeApproval(task) > 0) return "Answer"
  if (liveRow(task, now)?.state === "needs") return "Open"
  if (reviewWaits(task)) return "Review"
  return task.action === "implement" ? "Start" : "Open"
}

export function forYouItems(input: {
  tasks: TaskSummary[]
  shell: ShellGroups
  now: number
  /** Tasks whose App session waits for the person, also before the agent has attached to the task. */
  waiting?: ReadonlySet<string>
}): {
  items: ForYouItem[]
} {
  const { tasks, shell, now, waiting } = input
  // A task nobody works on that asks nothing stands in the quiet No agent group instead.
  const called = shell.idle.filter((task) => waiting?.has(task.id))
  const idle = new Set(shell.idle.map((task) => task.id))
  const listed = groupTasks(tasks, "", "", now).you.filter((task) => !idle.has(task.id))
  const candidates = [
    ...new Map([...shell.you, ...called, ...listed].map((task) => [task.id, task])).values(),
  ].sort((a, b) => (a.waitingSince ?? a.created) - (b.waitingSince ?? b.created))
  const needs = homeNeeds(candidates, now)

  const own = candidates.map((task): ForYouItem => {
    const group = needs.groups.find((g) => g.task.id === task.id)
    const step = attentionStep(task, group)
    const state = shellStatus(task, now).state
    const stuck = agentIdOf(task) === null || state === "stopped" || state === "waits-for-you"
    const first = group?.items[0]
    return {
      key: `task:${task.id}`,
      kind: stuck ? "task" : "turn",
      task: task.id,
      title: task.title,
      step,
      since: task.waitingSince ?? task.created,
      action: { label: attentionLabel(task, now), route: attentionTarget(task, step) },
      own: { task, group },
      ...(first ? { focus: first.id } : {}),
    }
  })

  return { items: own }
}

export const endedChat = (task: TaskSummary, now: number): boolean =>
  task.type === "chat" && liveRow(task, now)?.state === "stopped"

function liveMoment(task: TaskSummary, now: number): number | null {
  const signals = task.live?.signals ?? null
  if (signals === null) return null
  const lv = livenessOf(signals, now)
  return lv.state === "permission" || lv.state === "stopped" ? lv.at : (signals.hook?.at ?? null)
}

function taskWaitsLive(task: TaskSummary, now: number): boolean {
  const state = liveRow(task, now)?.state
  return state === "needs" || (state === "stopped-early" && !finalApproved(task))
}

function isIdleChatTurn(task: TaskSummary, now: number): boolean {
  if (task.type !== "chat" || liveRow(task, now)?.state !== "turn") return false
  return task.action === null && task.live?.question == null && (task.openItems ?? 0) === 0
}

function withLiveAttention(shell: ShellGroups, now: number): ShellGroups {
  const ended = shell.open.filter((task) => endedChat(task, now))
  const turns = shell.you.filter((task) => isIdleChatTurn(task, now))
  const added = shell.open.filter((task) => taskWaitsLive(task, now) && !shell.you.includes(task))
  const moved = new Map<string, TaskSummary>()
  for (const task of shell.open) {
    const at =
      task.type === "chat" && taskWaitsLive(task, now)
        ? liveMoment(task, now)
        : asksInChat(task, now)
          ? (task.live?.signals?.end?.at ?? null)
          : null
    if (at !== null) moved.set(task.id, { ...task, waitingSince: at })
  }
  if (ended.length === 0 && added.length === 0 && turns.length === 0 && moved.size === 0)
    return shell
  const same = (list: TaskSummary[]) => list.map((task) => moved.get(task.id) ?? task)
  const leaving = [...ended, ...turns]
  const you = same([...shell.you.filter((task) => !leaving.includes(task)), ...added]).sort(
    (a, b) => (a.waitingSince ?? a.created) - (b.waitingSince ?? b.created),
  )
  const running = same([...shell.running.filter((task) => !added.includes(task)), ...leaving])
  const idle = same(shell.idle.filter((task) => !added.includes(task)))
  return {
    ...shell,
    all: same(shell.all),
    open: same(shell.open),
    you,
    running,
    progress: running,
    idle,
  }
}

export function forYouIn(input: {
  tasks: TaskSummary[]
  project: string
  agent: string
  now: number
  waiting?: ReadonlySet<string>
}) {
  const { tasks, project, agent, now, waiting } = input
  const shell = withLiveAttention(shellGroups(tasks, project, agent, now), now)
  return {
    shell,
    ...forYouItems({
      tasks: shell.all,
      shell,
      now,
      waiting,
    }),
  }
}

export function homeNeedsYou(task: TaskSummary, now = Date.now()): boolean {
  return forYouIn({ tasks: [task], project: "", agent: "", now }).items.length > 0
}
