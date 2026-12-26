// A task's memory record as buckets: which lessons each step, or each attempt at a stage, used and kept.

import { FLOW_STEPS } from "../../core/flow.ts"
import type { MemoryStepLesson, MemoryTaskActivityView } from "../../memory-contracts.ts"

function humanizeStageKey(stageId: string): string {
  const known = FLOW_STEPS.find((step) => step.id === stageId)
  if (known) return known.label
  return stageId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part, idx) => (idx === 0 ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(" ")
}

type StepLists = {
  used: MemoryStepLesson[]
  saved: MemoryStepLesson[]
  revised?: MemoryStepLesson[]
  retired?: MemoryStepLesson[]
  confirmed?: MemoryStepLesson[]
}

export type MemoryStageBucket = StepLists & {
  key: string
  id: string
  label: string
  round?: number
  canMaintain?: boolean
}

export const keptCountOf = (lists: StepLists) =>
  [lists.revised, lists.retired, lists.confirmed].reduce((n, list) => n + (list?.length ?? 0), 0)

/** Every lesson the task names, by id; a reading that knows the title wins. */
function buildLessonLookup(data: MemoryTaskActivityView): Map<string, MemoryStepLesson> {
  const byId = new Map<string, MemoryStepLesson>()
  const named = Object.values(data.steps).flatMap((bucket) => [
    ...bucket.used,
    ...bucket.saved,
    ...(bucket.revised ?? []),
    ...(bucket.retired ?? []),
    ...(bucket.confirmed ?? []),
  ])
  for (const lesson of named)
    if (!byId.has(lesson.id) || lesson.title !== null) byId.set(lesson.id, lesson)
  return byId
}

type ResolveLesson = (id: string, reason?: string) => MemoryStepLesson

function lessonResolver(data: MemoryTaskActivityView): ResolveLesson {
  const lookup = buildLessonLookup(data)
  return (id, reason) => {
    const found = lookup.get(id)
    if (!found) return { id, title: id, ...(reason ? { reason } : {}) }
    return reason && !found.reason ? { ...found, reason } : found
  }
}

type MemoryAttempt = NonNullable<MemoryTaskActivityView["attempts"]>[number]

const filled = (key: "revised" | "retired" | "confirmed", list: MemoryStepLesson[]) =>
  list.length > 0 ? { [key]: list } : {}

/** What an attempt did to the lessons it kept; a list with nothing in it is left out. */
function keptLessons({ kept }: MemoryAttempt, resolve: ResolveLesson) {
  const named = (list: "revised" | "retired" | "confirmed") =>
    (kept?.[list] ?? []).map((item) => resolve(item.id, item.reason))
  return {
    ...filled("revised", named("revised")),
    ...filled(
      "retired",
      named("retired").map((lesson) => ({ ...lesson, retired: true as const })),
    ),
    ...filled("confirmed", named("confirmed")),
  }
}

function attemptBucket(attempt: MemoryAttempt, resolve: ResolveLesson): MemoryStageBucket {
  return {
    key: attempt.attemptId,
    id: attempt.stageId,
    label: attempt.stageLabel || humanizeStageKey(attempt.stageId),
    round: attempt.round,
    canMaintain: attempt.canMaintain,
    used: attempt.used.map((id) => resolve(id)),
    saved: attempt.saved.map((id) => resolve(id)),
    ...keptLessons(attempt, resolve),
  }
}

const hasLessons = (lists: StepLists) =>
  lists.used.length + lists.saved.length + keptCountOf(lists) > 0

/** One bucket per key in `data.steps`: known FLOW_STEPS first, then any custom hyphenated stage keys. */
function stepBuckets(data: MemoryTaskActivityView): MemoryStageBucket[] {
  const orderedKeys = [
    ...FLOW_STEPS.map((s) => s.id).filter((id) => id in data.steps),
    ...Object.keys(data.steps).filter((id) => !FLOW_STEPS.some((s) => s.id === id)),
  ]
  return orderedKeys.flatMap((id) => {
    const lists = data.steps[id]
    if (!lists || !hasLessons(lists)) return []
    return [
      {
        key: id,
        id,
        label: humanizeStageKey(id),
        canMaintain: id === "verify" || keptCountOf(lists) > 0,
        ...lists,
      },
    ]
  })
}

/**
 * The task's lessons by step. Attempt-aware factory records come first when present (they handle
 * hyphenated stages and repeated attempts); without them the steps' own lists stand.
 */
export function collectMemoryBuckets(data: MemoryTaskActivityView): MemoryStageBucket[] {
  const resolve = lessonResolver(data)
  const attempts = (data.attempts ?? [])
    .map((attempt) => attemptBucket(attempt, resolve))
    .filter(hasLessons)
  return attempts.length > 0 ? attempts : stepBuckets(data)
}
