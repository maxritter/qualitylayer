// The person's comments on lines of the code, as the task holds them. At the final review they are
// drafts that go with the decision (core/review/line-drafts.ts says what saving one sends); while agents
// work they are stored comments on the build, which an agent takes between its steps.

import type { Comment } from "../../core/gate/comments.ts"
import type { TaskDetail } from "../api.ts"

export { draftsOf, lineDraftsAfter } from "../../core/review/line-drafts.ts"

type Held = Pick<TaskDetail, "comments">

/** The comments on lines of the diff in the final review, as the task holds them. */
export const lineComments = (task: Held): Comment[] =>
  task.comments.filter((c) => c.doc === "final" && c.anchor !== undefined)

/** The comments on lines sent to the agents outside the final review, answered ones too. */
export const buildLineComments = (task: Held): Comment[] =>
  task.comments.filter((c) => c.build?.kind === "diff")
