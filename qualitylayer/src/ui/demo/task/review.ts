// The person's review of the usage-billing task once Verify turns to them: their own question on a line of the
// code, answered by the agent; and at `verify-rechecking` the comment they sent back with, whose fix is being
// checked while Approve stays.

import type { Comment } from "../../../core/gate/comments.ts"
import type { TaskDetail } from "../../api.ts"
import { exportReview } from "../person.ts"
import type { Area } from "./area.ts"
import { atReview, type Moment } from "./moments.ts"
import { demoLanes } from "./verify.ts"
import { DEMO_DIFF_FILE, DEMO_THREAD_LINE } from "./walkthrough.ts"

/** The person's own question on a line of the first file, drawn under that line, with the agent's answer. */
const LINE_THREAD: Comment = {
  id: "demo-wt-thread-1",
  doc: "final",
  quote: `${DEMO_DIFF_FILE}:${DEMO_THREAD_LINE}  const key = request.headers.get("x-request-id") ?? request.id`,
  remark: "Does a retry with a new request id count twice?",
  created: 1_791_000_000_000,
  answer:
    "No. The gateway keeps the first request id through every retry, so a retry is counted once.",
  answered: 1_791_000_300_000,
  anchor: { file: DEMO_DIFF_FILE, side: "new", line: DEMO_THREAD_LINE },
}

export const review: Area = {
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (!atReview(moment) || moment === "verify-light-ready") return task
    if (moment !== "verify-rechecking")
      return { ...task, verifyLanes: demoLanes("yours"), comments: [...task.comments, LINE_THREAD] }
    return {
      ...task,
      reviewFix: "judge",
      session: task.session ? { ...task.session, state: "busy" } : null,
      verifyLanes: demoLanes("rechecking"),
      comments: [...task.comments, LINE_THREAD],
      changesRequested: {
        at: Date.now() - 8 * 60_000,
        notes: [
          {
            id: "verify:feedback:email",
            label: "Your feedback",
            what: "Send the email at 100 % at once. Five minutes late is too late when the API is about to stop.",
            state: "done",
            reply:
              "The email at 100 % no longer waits for the five-minute total. The reviewer is checking it.",
          },
        ],
      },
      review: { ...exportReview(), round: 3, verified: false, openItems: [] },
    }
  },
}
