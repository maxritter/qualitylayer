// Verify is one page with two modes. While the agents check, fix or wait on a question it shows their
// board (BoardPage.tsx). Once it turns to the person (mode `yours` or `rechecking`), and after the task
// shipped, it shows the review: the code, the screens, the Done means as it ran and Approve
// (ReviewPage.tsx). The page changes in place; the step stays Verify.

import { inReview } from "../../model.ts"
import type { StepPageProps } from "../page-props.ts"
import { VerifyBoardPage } from "./BoardPage.tsx"
import { ReviewOnlyPage } from "./ReviewOnlyPage.tsx"
import { ReviewStepPage } from "./ReviewPage.tsx"

export function VerifyStepPage(props: StepPageProps) {
  // A review-only task has no Plan and no build behind it: its page shows what the review found.
  if (props.task.type === "review") return <ReviewOnlyPage {...props} />
  return inReview(props.task) ? <ReviewStepPage {...props} /> : <VerifyBoardPage {...props} />
}
