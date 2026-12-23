// The demo's tasks as its factory pages read them. Those pages load later than the demo's own API, so
// the API leaves its task list here and a run always stands where its task does.

import type { TaskDetail } from "../api.ts"

let read: () => readonly TaskDetail[] = () => []

export const showTasksInRuns = (tasks: () => readonly TaskDetail[]) => {
  read = tasks
}

export const taskInRuns = (id: string) => read().find((task) => task.id === id)
