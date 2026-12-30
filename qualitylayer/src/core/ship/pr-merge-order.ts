// A task's pull requests in the order they merge, the one it is about now, and whether only its merge is
// left. Nothing touches the machine, so the App reads this module too.

import { gatesNow } from "./pr-gate-words.ts"
import { isWaiting, type PullRequestLife } from "./pr-words.ts"

/** The task's pull requests in the order they merge. */
export function inMergeOrder(life: PullRequestLife): PullRequestLife[] {
  const { beside = [], ...own } = life
  const first = beside.filter(({ order }) => order === "before")
  return [...first, own, ...beside.filter(({ order }) => order !== "before")]
}

/** The request the task is about now: the one that asks for something, else the next to merge, else its own. */
export function currentRequest<T extends PullRequestLife | undefined>(
  life: T,
): T | PullRequestLife {
  if (life === undefined) return life
  const all = inMergeOrder(life)
  return (
    all.find((each) => isWaiting(each.waiting)) ?? all.find(({ state }) => state === "open") ?? life
  )
}

/** Only the merge is left: every check and gate passed, nothing waits, and nothing stands before it. */
export function mayMerge(life: PullRequestLife): boolean {
  if (life.state !== "open" || isWaiting(life.waiting) || life.changesRequested) return false
  if (life.hold || life.mergeAfter || life.vetoes || life.unread) return false
  const builds = (life.gates ?? []).filter(({ after }) => after === "builds")
  const passed = gatesNow(life).filter(({ state }) => state === "passed")
  return (
    life.checks.length > 0 &&
    life.checks.every(({ result }) => result === "passed") &&
    passed.length === builds.length
  )
}
