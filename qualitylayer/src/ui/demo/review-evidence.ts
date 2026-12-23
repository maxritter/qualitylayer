// Whether the code is still the one that passed, and what approving it would push, as the server adds both to a
// change that waits for the person or has been approved.

import type { TaskDetail } from "../api.ts"
import { atYourReview } from "./verify-mode.ts"

const CHECKED = "7d2c1e0".padEnd(64, "0")

export function withReviewEvidence(task: TaskDetail, params: URLSearchParams): void {
  if (task.stage === "shipped")
    task.reviewEvidence = { current: true, currentCode: CHECKED, checkedCode: CHECKED }
  if (!atYourReview(task)) return
  const changed = params.get("review-code") === "changed"
  task.reviewEvidence = {
    current: !changed,
    currentCode: changed ? "9c41d0e".padEnd(64, "0") : CHECKED,
    checkedCode: CHECKED,
  }
  const branch = task.branch ?? "feat/usage-billing"
  const commands = [
    `git push -u origin ${branch}`,
    "gh pr create --base main --body-file records/pull-request-body.md",
  ]
  task.review = {
    round: null,
    judge: null,
    verified: false,
    doneMeans: [],
    tiles: [],
    pictures: [],
    proofs: [],
    second: null,
    tryIt: [],
    notVerified: [],
    threads: [],
    reviewers: [],
    pushed: false,
    pr: null,
    ...task.review,
    approve: {
      branch,
      pullRequest: { ok: true, reason: null },
      commands,
      text: commands.join("\n"),
      lastError: null,
    },
  }
}
