// The line comments of the final review as the task holds them. What saving one sends is in
// core/review/line-drafts.ts. The walkthrough counts them; the workspace saves them.

import type { TaskDetail } from "../api.ts"

export { draftsOf, lineDraftsAfter } from "../../core/review/line-drafts.ts"

/** The comments on lines of the diff in the final review, as the task holds them. */
export const lineComments = (task: Pick<TaskDetail, "comments">) =>
  task.comments.filter((c) => c.doc === "final" && c.anchor !== undefined)
