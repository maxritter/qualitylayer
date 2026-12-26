// What a task's status is read from: its row in the list, with the open task's own question when known.

import type { TaskDetail, TaskSummary } from "../../server/api.ts"

export type StatusInput = TaskSummary & Partial<Pick<TaskDetail, "question" | "outside">>
