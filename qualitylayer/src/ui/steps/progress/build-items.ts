// The build as rows: one per step of the Plan. Every step an agent is on reads as working, so the list
// shows what runs side by side.

import type { TimelineSlice, TimelineTask } from "../../../core/timeline.ts"
import type { TaskDetail } from "../../api.ts"
import { isNamed } from "../readiness.ts"
import { filledDetail, type StageItem, type StageItemPart } from "./items.ts"

type BuildTask = Pick<TaskDetail, "timeline" | "live" | "changedFiles">

/** The steps in work: those agents reported on lately, else the one the builder last named. */
function stepsInWork({ timeline, live }: BuildTask): ReadonlySet<number> {
  const slices = timeline?.slices ?? []
  const active = live?.progress?.activeSlices ?? []
  if (active.length > 0) return new Set(active)
  const named = timeline?.builder?.task
  return new Set(slices.filter((s) => s.tasks.some((t) => t.id === named)).map((s) => s.n))
}

const names = (path: string, file: string) => path === file || file.endsWith(`/${path}`)

/** How many files a step changed: its commits say, or before one the changed files its cards name. */
function filesOf(slice: TimelineSlice, changed: readonly string[]): number {
  if (slice.filesChanged) return slice.filesChanged
  const own = slice.tasks.flatMap((task) => task.files.map((file) => file.path))
  return changed.filter((file) => own.some((path) => names(path, file))).length
}

function partOf(task: TimelineTask, timeline: NonNullable<BuildTask["timeline"]>): StageItemPart {
  const inWork = !task.checked && (task.state === "building" || timeline.builder?.task === task.id)
  const line = inWork && timeline.builder?.task === task.id ? timeline.builder.line : ""
  return {
    key: task.id,
    title: task.title,
    state: task.checked ? "done" : inWork ? "working" : "waiting",
    ...(line ? { line } : {}),
  }
}

/** A step or card still being written has a number for a name; it waits until it has its own. */
export const namedTasks = (slice: TimelineSlice): TimelineTask[] =>
  isNamed(slice.title, `Slice ${slice.n}`)
    ? slice.tasks.filter((task) => isNamed(task.title, task.id))
    : []

export function buildItems(task: BuildTask): StageItem[] {
  const { timeline } = task
  if (!timeline) return []
  const working = stepsInWork(task)
  return timeline.slices.flatMap((slice): StageItem[] => {
    const tasks = namedTasks(slice)
    if (tasks.length === 0) return []
    const done = slice.tasks.every((each) => each.checked)
    const inWork = !done && working.has(slice.n)
    const parts = tasks.map((each) => partOf(each, timeline))
    const starts = tasks.flatMap((each) => (each.checked ? [] : (each.started ?? [])))
    return [
      {
        key: `step-${slice.n}`,
        title: slice.title,
        state: done ? "done" : inWork ? "working" : "waiting",
        ...(inWork && starts.length > 0 ? { since: Math.min(...starts) } : {}),
        ...(done
          ? { code: { slice: slice.n, files: filesOf(slice, task.changedFiles ?? []) } }
          : {}),
        detail: filledDetail({
          text: slice.summary,
          // A card of a step nobody is on says nothing about now, whatever it last reported.
          parts: inWork
            ? parts
            : parts.map((part) =>
                part.state === "working" ? { ...part, state: "waiting" } : part,
              ),
        }),
      },
    ]
  })
}

/** Every step and card has its name: a half-written plan of steps never replaces a whole one. */
export const buildIsWhole = ({ timeline }: BuildTask): boolean =>
  (timeline?.slices.length ?? 0) > 0 &&
  timeline?.slices.every(
    (slice) => slice.tasks.length > 0 && namedTasks(slice).length === slice.tasks.length,
  ) === true
