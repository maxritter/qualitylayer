// The person's review of the payments task once Verify turns to them: their own question on a line of the
// code, answered by the agent; and at `verify-rechecking` the comment they sent back with, whose fix is being
// checked while Approve stays.

import type { Comment } from "../../../core/gate/comments.ts"
import type { TaskDetail } from "../../api.ts"
import type { Area } from "./area.ts"
import { atReview, type Moment } from "./moments.ts"
import { DEMO_DIFF_FILE, DEMO_THREAD_LINE } from "./walkthrough.ts"

/** The person's own question on a line of the first file, drawn under that line, with the agent's answer. */
const LINE_THREAD: Comment = {
  id: "demo-wt-thread-1",
  doc: "final",
  quote: `${DEMO_DIFF_FILE}:${DEMO_THREAD_LINE}      key: attempt.key,`,
  remark: "Can a retry end up with another key here?",
  created: 1_791_000_000_000,
  answer:
    "No. The key comes from the attempt that was saved with the order, so a retry sends the same one. Only a declined card starts a new attempt.",
  answered: 1_791_000_300_000,
  anchor: { file: DEMO_DIFF_FILE, side: "new", line: DEMO_THREAD_LINE },
}

export const review: Area = {
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (!atReview(moment) || moment === "verify-light-ready") return task
    if (moment !== "verify-rechecking")
      return { ...task, comments: [...task.comments, LINE_THREAD] }
    return {
      ...task,
      session: task.session ? { ...task.session, state: "busy" } : null,
      comments: [...task.comments, LINE_THREAD],
      changesRequested: {
        at: Date.now() - 8 * 60_000,
        notes: [
          {
            id: "verify:feedback:email",
            label: "Your feedback",
            what: "Send the email about a cancelled order at once. An hour later the customer has bought it elsewhere.",
            state: "done",
            reply:
              "The email now leaves the moment the order is cancelled, not with the hourly ones. The reviewer is checking it.",
          },
        ],
      },
    }
  },
}
