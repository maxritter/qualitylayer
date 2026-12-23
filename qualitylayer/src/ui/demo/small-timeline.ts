// The build of one of the demo's smaller stories as the server reads it, from the steps its code viewer shows
// (`small-changes.ts`): the bug's fix and the small change. So the list, the counts and the code agree.

import type { WalkSlice } from "../../core/review/walkthrough.ts"
import type { Timeline, TimelineTask } from "../../core/timeline.ts"

const MIN = 60_000

/** `done` tasks are finished, in order; the next one is in work. `line` is what its builder does now. */
export function smallTimeline(steps: readonly WalkSlice[], done: number, line: string): Timeline {
  const tasks = steps.flatMap((step) => step.tasks.map((task) => ({ ...task, files: step.files })))
  const now = tasks[done]
  const cardOf = (task: { id: string; title: string }, step: WalkSlice): TimelineTask => {
    const checked = tasks.findIndex(({ id }) => id === task.id) < done
    const own = step.files.filter((file) => step.tasks.length === 1 || file.tasks.includes(task.id))
    return {
      id: task.id,
      title: task.title,
      checked,
      state: checked ? "done" : task.id === now?.id ? "building" : "open",
      objective: step.summary,
      files: own.map(({ path }) => ({ path, mark: "~", note: "" })),
      testFirst: null,
      dod: [],
      proof: null,
      design: [],
      owner: null,
      userAction: null,
      ...(task.id === now?.id ? { started: Date.now() - 4 * MIN } : {}),
    }
  }
  return {
    slices: steps.map((step) => {
      const cards = step.tasks.map((task) => cardOf(task, step))
      return {
        n: step.n,
        title: step.title,
        summary: step.summary,
        validation: "",
        risky: null,
        commit: null,
        ...(cards.every(({ checked }) => checked) ? { filesChanged: step.files.length } : {}),
        tasks: cards,
      }
    }),
    notes: [],
    builder: now === undefined ? null : { task: now.id, line, at: Date.now() - 5_000 },
    judge: null,
    commits: [],
    plan: { commit: null, diff: "" },
    tries: [],
    notVerified: [],
    docsImpact: [],
    prerequisites: [],
    contracts: [],
  }
}
