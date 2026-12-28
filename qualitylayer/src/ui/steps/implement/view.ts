// The build as its page draws it, from the task's records: every step with its tasks, the ones agents
// are on now, and the one where a stopped build stands. Plain data, so every rule is tested without a page.

import { shellStatus } from "../../../core/interaction-shell/status.ts"
import type { Timeline, TimelineSlice, TimelineTask } from "../../../core/timeline.ts"
import type { TaskDetail } from "../../api.ts"
import { isNamed } from "../readiness.ts"

export type CardState = "done" | "building" | "stopped" | "next"

/** A task of a step: the agents' card, and what its builder says while it is built. */
export type TaskCard = {
  id: string
  title: string
  state: CardState
  /** A bug's card: `reproduce` or `fix`. */
  role?: string
  objective?: string
  files: string[]
  testFirst?: string
  /** The Done when lines, the verify command last. */
  dod: string[]
  line?: string
  /** The word for a stop that ends by itself. */
  halt?: "Paused"
}

export type StepStatus = "done" | "run" | "progress" | "wait"

export type BoardStep = {
  n: number
  title: string
  summary: string
  status: StepStatus
  cards: TaskCard[]
  dependsOn: number[]
  files: number
  /** Since when agents are on it. */
  since?: number
}

export type BuildView = {
  steps: BoardStep[]
  columns: NonNullable<Timeline["columns"]>
}

type BuildTask = Pick<TaskDetail, "timeline" | "live" | "changedFiles">
type Work = { line: string; since?: number }

/** An older machine names only the steps in work: their open tasks somebody reported on are. */
function workInSteps({ timeline, live }: BuildTask): [string, Work][] {
  const active = live?.progress?.activeSlices ?? []
  const builder = timeline?.builder
  return (timeline?.slices ?? [])
    .filter(({ n }) => active.includes(n))
    .flatMap(({ tasks }) => tasks)
    .flatMap(({ id, checked, started }): [string, Work][] =>
      checked || started === undefined
        ? []
        : [[id, { line: builder?.task === id ? builder.line : "", since: started }]],
    )
}

/** The tasks in work: those agents reported on lately, else the one the builder last named. */
export function workOf(task: BuildTask): ReadonlyMap<string, Work> {
  const activity = task.live?.progress?.activity
  const work =
    activity?.map(({ task: id, line, started }): [string, Work] => [
      id,
      { line, since: started },
    ]) ?? workInSteps(task)
  if (work.length > 0) return new Map(work)
  const builder = task.timeline?.builder
  return builder?.task ? new Map([[builder.task, { line: builder.line }]]) : new Map()
}

/** A step or card still being written has a number for a name; it waits until it has its own. */
export const namedTasks = (slice: TimelineSlice): TimelineTask[] =>
  isNamed(slice.title, `Slice ${slice.n}`)
    ? slice.tasks.filter((task) => isNamed(task.title, task.id))
    : []

/** Every step and card has its name: a half-written plan of steps never replaces a whole one. */
export const buildIsWhole = ({ timeline }: Pick<TaskDetail, "timeline">): boolean =>
  (timeline?.slices.length ?? 0) > 0 &&
  timeline?.slices.every(
    (slice) => slice.tasks.length > 0 && namedTasks(slice).length === slice.tasks.length,
  ) === true

const names = (path: string, file: string) => path === file || file.endsWith(`/${path}`)

/** How many files a step changed: its commits say, or before one the changed files its cards name. */
function filesOf(slice: TimelineSlice, changed: readonly string[]): number {
  if (slice.filesChanged) return slice.filesChanged
  const own = slice.tasks.flatMap((task) => task.files.map((file) => file.path))
  return changed.filter((file) => own.some((path) => names(path, file))).length
}

type Now = {
  work: ReadonlyMap<string, Work>
  /** Agents work: what they are on is in work; otherwise it is where the build stopped or stands. */
  active: boolean
  stopped: false | "Stopped" | "Paused"
  changed: readonly string[]
}

function cardState({ checked, id }: TimelineTask, { work, active, stopped }: Now): CardState {
  if (checked) return "done"
  if (!work.has(id)) return "next"
  if (active) return "building"
  return stopped ? "stopped" : "next"
}

function cardOf(task: TimelineTask, now: Now): TaskCard {
  const state = cardState(task, now)
  const line = state === "building" ? now.work.get(task.id)?.line : undefined
  return {
    id: task.id,
    title: task.title,
    state,
    ...(task.role ? { role: task.role } : {}),
    ...(task.objective ? { objective: task.objective } : {}),
    files: task.files.map((file) => file.path),
    ...(task.testFirst ? { testFirst: task.testFirst.text } : {}),
    dod: [...task.dod, ...(task.proof ? [`verify: \`${task.proof}\``] : [])],
    ...(line ? { line } : {}),
    ...(state === "stopped" && now.stopped === "Paused" ? { halt: "Paused" as const } : {}),
  }
}

function statusOf(cards: readonly TaskCard[], whole: boolean): StepStatus {
  if (whole && cards.every(({ state }) => state === "done")) return "done"
  if (cards.some(({ state }) => state === "building")) return "run"
  return cards.some(({ state }) => state === "done") ? "progress" : "wait"
}

/** Since when a step is worked on: its reports say, or the first of its open tasks. */
function sinceOf(slice: TimelineSlice, cards: readonly TaskCard[], { work }: Now) {
  const reported = cards.flatMap(({ id }) => work.get(id)?.since ?? [])
  const begun = reported.length > 0 ? reported : slice.tasks.flatMap((task) => task.started ?? [])
  return begun.length > 0 ? Math.min(...begun) : undefined
}

function stepOf(slice: TimelineSlice, tasks: readonly TimelineTask[], now: Now): BoardStep {
  const cards = tasks.map((task) => cardOf(task, now))
  const status = statusOf(cards, tasks.length === slice.tasks.length)
  const since = status === "run" ? sinceOf(slice, cards, now) : undefined
  return {
    n: slice.n,
    title: slice.title,
    summary: slice.summary,
    status,
    cards,
    dependsOn: slice.dependsOn ?? [],
    files: status === "done" ? filesOf(slice, now.changed) : 0,
    ...(since === undefined ? {} : { since }),
  }
}

const NOTHING: BuildView = { steps: [], columns: [] }

/** Whether a build stands still, and whether it goes on by itself. */
function stopOf(task: TaskDetail, at: number): Now["stopped"] {
  const { state, signals } = shellStatus(task, at)
  if (signals?.limit) return signals.limit.resumeAt == null ? "Stopped" : "Paused"
  return state === "stopped" ? "Stopped" : false
}

/** `active`: agents work on this very stage. */
export function buildView(task: TaskDetail, active: boolean, at: number): BuildView {
  const { timeline } = task
  if (!timeline) return NOTHING
  const stopped = active ? false : stopOf(task, at)
  const now: Now = { work: workOf(task), active, stopped, changed: task.changedFiles ?? [] }
  return {
    steps: timeline.slices.flatMap((slice) => {
      const tasks = namedTasks(slice)
      return tasks.length === 0 ? [] : [stepOf(slice, tasks, now)]
    }),
    columns: timeline.columns ?? [],
  }
}

const AT_REST: Partial<Record<CardState, CardState>> = { building: "next" }

/** A view kept from while agents worked, now that nobody does. */
export function restingView(view: BuildView): BuildView {
  const steps = view.steps.map((step): BoardStep => {
    if (step.status !== "run") return step
    const { since: _since, ...rest } = step
    const cards = step.cards.map(({ line: _line, ...card }) => ({
      ...card,
      state: AT_REST[card.state] ?? card.state,
    }))
    return { ...rest, cards, status: statusOf(cards, false) }
  })
  return { ...view, steps }
}
