// The sidebar's groups with the App's own runs counted in: a task an agent builds or plans runs, and
// one that waits for the person or stopped moves to them.

import type { TaskSummary } from "./api.ts"
import type { ShellGroups } from "./shell/model.ts"

export type ManagedRunGroups = {
  builds: ReadonlySet<string>
  planners?: ReadonlySet<string>
  attention: ReadonlySet<string>
  blocked?: ReadonlySet<string>
}

/** Each task once, where it first appears. */
const eachOnce = (tasks: readonly TaskSummary[]): TaskSummary[] => [
  ...new Map(tasks.map((task) => [task.id, task])).values(),
]

/** A live builder removes only the launch prompt, never an outstanding human choice. */
export function projectBuildGroups(groups: ShellGroups, managed?: ManagedRunGroups): ShellGroups {
  if (!managed) return groups
  const worked = (task: TaskSummary) =>
    managed.builds.has(task.id) || managed.planners?.has(task.id) === true
  const calls = (task: TaskSummary) => managed.attention.has(task.id)
  const quiet = (task: TaskSummary) => !managed.blocked?.has(task.id) && !calls(task)
  const builds = groups.open.filter(worked)
  const running = eachOnce([...groups.running, ...builds]).filter(quiet)
  return {
    ...groups,
    you: eachOnce([
      ...groups.you.filter((task) => !worked(task) || calls(task)),
      ...[...builds, ...groups.idle, ...groups.running].filter(calls),
    ]),
    running,
    progress: running,
    // An agent just started for it, or stopped on something the person has to see.
    idle: groups.idle.filter((task) => !running.includes(task) && quiet(task)),
  }
}
