// The Create pull request sheet in the demo: the facts it shows and the three steps of its click, on
// this memory only. No git, no GitHub. `?publish=files` in the address shows a change that is not
// committed yet, so the sheet's commit block can be seen.

import type { PublishInput, PublishStep, StepResult } from "../../core/ship/publish.ts"
import type { PublishFacts } from "../../core/ship/publish-facts.ts"
import type { TaskDetail } from "../api.ts"
import { openedPullRequest } from "./task/pull-request.ts"
import { DEMO_WHY } from "./task/walkthrough.ts"

const HEAD = "7d2c1e0b4a9f3c58e1d62a07b9c4f8e3d5a1b2c6"
const committed = new WeakSet<TaskDetail>()
const pushed = new WeakSet<TaskDetail>()

const asksForFiles = () =>
  typeof location !== "undefined" && new URLSearchParams(location.search).get("publish") === "files"

const branchOf = (task: TaskDetail) => task.landing?.branch ?? task.branch ?? `feat/${task.slug}`

export function demoPublishFacts(task: TaskDetail): PublishFacts {
  const waits = asksForFiles() && !committed.has(task)
  const project = task.projectName.includes("/") ? task.projectName : `acme/${task.projectName}`
  return {
    revision: "demo",
    destination: {
      provider: "github",
      host: "github.com",
      project,
      web: `https://github.com/${project}`,
    },
    pushTo: [`github.com/${project}`],
    to: "demo",
    how: "create",
    branch: branchOf(task),
    base: task.landing?.base ?? "main",
    newBranch: false,
    remote: true,
    pushed: pushed.has(task),
    commits: waits
      ? []
      : (task.timeline?.commits ?? []).map(({ sha, subject }) => ({ sha, subject })),
    files: waits
      ? [
          { path: "src/metering/dedupe.ts", status: "added" },
          { path: "src/metering/usage.ts", status: "changed" },
          { path: "src/usage/empty-state.tsx", status: "changed" },
          { path: "tests/metering/dedupe.test.ts", status: "added" },
        ]
      : [],
    others: ["docs/notes.md"],
    message: `${task.title}\n\n${DEMO_WHY}`,
  }
}

export function applyPublishStep(
  task: TaskDetail,
  step: PublishStep,
  _input: PublishInput,
  onChange: () => void,
): StepResult {
  const branch = branchOf(task)
  const commit = task.landing?.approvedHead ?? HEAD
  if (step === "commit") {
    committed.add(task)
    return { done: true, commit, subject: task.title, branch }
  }
  if (step === "push") {
    pushed.add(task)
    return { done: true, branch, commit }
  }
  const request = openedPullRequest(Date.now())
  task.pullRequest = { ...request, branch }
  onChange()
  return { done: true, url: request.url, number: request.number }
}
