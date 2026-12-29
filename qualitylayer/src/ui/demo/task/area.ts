// What one area of the demo task (research, batch, plan, implement, verify, review)
// may supply. Each area lives in its own module, so each part of the story is in one place.

import type { TaskDetail } from "../../api.ts"
import type { Moment } from "./moments.ts"

export type Area = {
  /** Documents by file name that replace the base text once the step's file is written. */
  documents?: Record<string, string>
  /** Changes the task one moment shows: its items, parts or live state. */
  patch?: (task: TaskDetail, moment: Moment) => TaskDetail
}
