// A task in Implement whose agent works, with the steps a test gives it.

import type { StepActivity } from "../../src/core/live/progress.ts"
import type { TimelineSlice, TimelineTask } from "../../src/core/timeline.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { demoTask } from "../../src/ui/demo/task/index.ts"
import type { StagePlace } from "../../src/ui/steps/progress/place.ts"

export const NOW = Date.now()
export const MIN = 60_000

export const signals = (patch: object = {}) => ({
  sessionId: "s1",
  agent: "claude-code",
  process: "alive",
  hook: { event: "PostToolUse", at: NOW - 1_000, words: "Edited a.ts" },
  transcript: NOW - 1_000,
  cli: null,
  question: null,
  tool: null,
  ask: null,
  end: null,
  agents: [],
  ...patch,
})

/** The signs of a session that ended an hour ago. */
export const gone = (patch: object = {}) =>
  signals({
    process: "gone",
    stoppedAt: NOW - 60 * MIN,
    end: { kind: "crash", at: NOW - 60 * MIN },
    ...patch,
  })

export const card = (id: string, patch: Partial<TimelineTask> = {}): TimelineTask => ({
  id,
  title: `Task ${id} headline`,
  checked: false,
  state: "open",
  objective: `What ${id} does. And more.`,
  files: [{ path: `src/${id}.ts`, mark: "", note: "" }],
  testFirst: null,
  dod: [],
  proof: null,
  design: [],
  owner: null,
  userAction: null,
  ...patch,
})

export const done = { checked: true, state: "done" } as const

export const step = (
  n: number,
  tasks: TimelineTask[],
  patch: Partial<TimelineSlice> = {},
): TimelineSlice => ({
  n,
  title: `Step ${n} takeaway`,
  summary: `What step ${n} does.`,
  validation: "",
  commit: null,
  tasks,
  ...patch,
})

export const activity = (
  slice: number,
  task: string,
  minutes: number,
  line = "",
): StepActivity => ({
  slice,
  task,
  line,
  at: NOW - 1_000,
  started: NOW - minutes * MIN,
})

/** Two steps finished or waiting around two that run side by side. */
export const FOUR = [
  step(1, [card("T1", done), card("T2", done)]),
  step(2, [card("T3", done), card("T4"), card("T5")], { dependsOn: [1] }),
  step(3, [card("T6")], { dependsOn: [1] }),
  step(4, [card("T7")], { dependsOn: [2, 3] }),
]

type Build = {
  activity?: StepActivity[]
  builder?: { task: string; line: string; at: number } | null
  notes?: NonNullable<TaskDetail["timeline"]>["notes"]
  signals?: object
}

export function buildTask(
  slices: TimelineSlice[],
  { activity: rows = [], builder = null, notes = [], ...live }: Build = {},
  patch: Partial<TaskDetail> = {},
): TaskDetail {
  const task = demoTask("now", NOW)
  return {
    ...task,
    action: null,
    helpers: [],
    checkProgress: [],
    changedFiles: [],
    timeline: { ...task.timeline, slices, builder, notes, columns: [] },
    live: {
      ...task.live,
      needs: [],
      question: null,
      signals: live.signals ?? signals(),
      progress: { ...task.live?.progress, activity: rows },
    },
    ...patch,
  } as TaskDetail
}

export const BUILD: StagePlace = {
  surface: "build",
  step: "implement",
  stage: null,
  run: null,
  attempt: undefined,
  stop: null,
}
