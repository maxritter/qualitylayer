import { err } from "../../ctx.ts"

export const CHAT_WORKFLOW_MESSAGE = "this is a Chat; Convert to task first"
export const REVIEW_WORKFLOW_MESSAGE =
  "this is a review: it has no Plan, build or gates. Its verbs are qualitylayer review brief | independent | save | post"

/** A workflow verb on a one-step task: a Chat converts first; a review has its own verbs. */
export function chatWorkflowRefusal(type: string = "chat") {
  return err({
    code: "bad_args",
    message: type === "review" ? REVIEW_WORKFLOW_MESSAGE : CHAT_WORKFLOW_MESSAGE,
  })
}
