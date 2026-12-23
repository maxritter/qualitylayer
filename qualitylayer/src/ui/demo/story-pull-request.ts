// What happens to a pull request the visitor opened: its checks run and pass, then somebody merges it on GitHub.

import type { TaskDetail } from "../api.ts"
import { openedPullRequest, showPullRequest } from "./task/pull-request.ts"

type Opened = Parameters<typeof openedPullRequest>[1]

/** The three states in their order, each with what it shows; the story path waits between them. */
export function pullRequestStates(task: TaskDetail, opened: Opened) {
  const life = openedPullRequest(Date.now(), opened)
  const checks = life.checks.map((check) => ({
    ...check,
    result: "passed" as const,
    detail: "success",
  }))
  return {
    open: () => showPullRequest(task, life),
    passed: () => showPullRequest(task, { ...life, checks, readAt: Date.now() }),
    merged: () => showPullRequest(task, { ...life, checks, state: "merged", readAt: Date.now() }),
  }
}
