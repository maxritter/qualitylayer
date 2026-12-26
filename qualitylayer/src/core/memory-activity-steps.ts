// The lesson ids a task's memory activity keeps under each step, bounded in number.

import type { MemoryKeptList, MemoryStepActivity, MemoryTaskActivity } from "../memory-contracts.ts"
import { segment } from "./memory/validation.ts"

/** Safe generalized stage key: lowercase/digits/hyphens/underscores, supporting >10 custom stages. */
const STEP_NAME = /^[a-z0-9][a-z0-9_-]{0,63}$/

const FORBIDDEN_STEP_KEYS = new Set(["__proto__", "prototype"])

export function isValidStepKey(name: string): boolean {
  return STEP_NAME.test(name) && !FORBIDDEN_STEP_KEYS.has(name)
}

export function emptySteps(): Record<string, MemoryStepActivity> {
  return Object.create(null) as Record<string, MemoryStepActivity>
}

/** The most lesson ids one step keeps in each list. */
export const MEMORY_STEP_IDS_MAX = 20

export const idList = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((id): id is string => typeof id === "string" && segment(id))
        .slice(-MEMORY_STEP_IDS_MAX)
    : []

/** Review's lists of the lessons it kept true hold this many ids each. */
export const MEMORY_KEPT_IDS_MAX = 10

export const KEPT_LISTS: MemoryKeptList[] = ["revised", "retired", "confirmed"]

export function readSteps(value: unknown): Record<string, MemoryStepActivity> {
  const steps = emptySteps()
  if (!value || typeof value !== "object" || Array.isArray(value)) return steps
  for (const [name, entry] of Object.entries(value)) {
    if (!isValidStepKey(name) || !entry || typeof entry !== "object") continue
    const lists = entry as Record<string, unknown>
    const stepEntry: MemoryStepActivity = { used: idList(lists.used), saved: idList(lists.saved) }
    for (const list of KEPT_LISTS) {
      if (Array.isArray(lists[list])) {
        const kept = idList(lists[list]).slice(-MEMORY_KEPT_IDS_MAX)
        if (kept.length > 0 || name === KEEPING_STEP) stepEntry[list] = kept
      }
    }
    steps[name] = stepEntry
  }
  return steps
}

/** The step whose lists keep what the person's review did to the project's lessons in v15. */
export const KEEPING_STEP = "verify"

/** The step a task's lessons count under: its stage, with a shipped one in Verify. */
export const stepOf = (stage: string): string => (stage === "shipped" ? "verify" : stage)

/** The activity with `ids` added to the step's list, newest last: an id used again moves to the end. */
export function withStepIds(
  current: MemoryTaskActivity,
  stage: string,
  list: "used" | "saved",
  ids: readonly string[],
): MemoryTaskActivity {
  const step = stepOf(stage)
  if (!isValidStepKey(step) || ids.length === 0) return current
  const steps = Object.assign(emptySteps(), current.steps ?? emptySteps())
  const entry = steps[step] ?? { used: [], saved: [] }
  const merged = [...entry[list].filter((id) => !ids.includes(id)), ...ids]
  steps[step] = { ...entry, [list]: merged.slice(-MEMORY_STEP_IDS_MAX) }
  return { ...current, steps }
}
