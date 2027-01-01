// What approving a finished change would push, as the server adds it to a change that waits for the person.

import type { TaskDetail } from "../api.ts"
import { atYourReview } from "./verify-mode.ts"

export function withApproveChoices(task: TaskDetail): void {
  if (!atYourReview(task)) return
  const branch = task.branch ?? "fix/double-charges"
  const commands = [
    `git push -u origin ${branch}`,
    "gh pr create --base main --body-file records/pull-request-body.md",
  ]
  task.reviewApproval = {
    branch,
    pullRequest: { ok: true, reason: null },
    commands,
    text: commands.join("\n"),
    lastError: null,
  }
}
