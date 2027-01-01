// The Create pull request sheet in the demo: the facts it shows and the three steps of its click, on
// this memory only. No git, no GitHub. An approved change nobody committed yet lists its files.

import { lineTotal } from "../../core/review/line-counts.ts"
import type { PublishInput, PublishStep, StepResult } from "../../core/ship/publish.ts"
import type { PublishFacts } from "../../core/ship/publish-facts.ts"
import type { TaskDetail } from "../api.ts"
import { readTaskWalkthrough } from "./api-task-docs.ts"
import { changesOf } from "./small-changes.ts"
import { picturedDescription, resultLead } from "./stop-description.ts"
import type { StoryPath } from "./story-path.ts"
import { tellsPayments } from "./story-place.ts"
import { SLICES } from "./task/implement.ts"
import { isSmallChange } from "./task/light.ts"

const HEAD = "7d2c1e0b4a9f3c58e1d62a07b9c4f8e3d5a1b2c6"
/** One commit for each slice of the payments task; a smaller change is a single one. */
const commitsOf = (task: TaskDetail): PublishFacts["commits"] =>
  tellsMainStory(task)
    ? SLICES.map(([subject], at) => ({
        sha: `${SLICES.length - 1 - at}${HEAD}`.slice(-40),
        subject,
      }))
    : [{ sha: HEAD, subject: task.title }]
const pushed = new WeakSet<TaskDetail>()

const tellsMainStory = (task: TaskDetail) => tellsPayments(task.id) && !isSmallChange(task)

type PublishFile = PublishFacts["files"][number]

const changeOf = (task: TaskDetail) => readTaskWalkthrough(task, null)
const projectOf = (task: TaskDetail) =>
  task.projectName.includes("/") ? task.projectName : `acme/${task.projectName}`

/** The approved files no commit holds yet, each with what happened to it. */
function waitingFiles(task: TaskDetail): PublishFile[] {
  const added = new Set(
    changeOf(task)
      .files.filter(({ status }) => status === "A")
      .map(({ path }) => path),
  )
  return (task.landing?.uncommitted?.files ?? []).map((path) => ({
    path,
    status: added.has(path) ? "added" : "changed",
  }))
}

const branchOf = (task: TaskDetail) => task.landing?.branch ?? task.branch ?? `feat/${task.slug}`

export async function demoPublishFacts(task: TaskDetail): Promise<PublishFacts> {
  const files = waitingFiles(task)
  const project = projectOf(task)
  const pictured = await picturedDescription(task)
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
    commits: files.length > 0 ? [] : commitsOf(task),
    files,
    others: ["docs/notes.md"],
    message: `${task.title}\n\n${await resultLead(task)}`.trim(),
    ...(pictured === undefined ? {} : { pictured }),
  }
}

export function applyPublishStep(
  task: TaskDetail,
  step: PublishStep,
  _input: PublishInput,
  onChange: () => void,
  path: Pick<StoryPath, "opened">,
): StepResult {
  const branch = branchOf(task)
  const commit = task.landing?.approvedHead ?? HEAD
  if (step === "commit") {
    if (task.landing) {
      const { uncommitted: _taken, ...landing } = task.landing
      task.landing = landing
    }
    return { done: true, commit, subject: task.title, branch }
  }
  if (step === "push") {
    pushed.add(task)
    return { done: true, branch, commit }
  }
  const { files } = changesOf(changeOf(task))
  // No double charges keeps the number its other moments have.
  const number = tellsMainStory(task) ? 436 : 413
  const url = `https://github.com/${projectOf(task)}/pull/${number}`
  path.opened(task, {
    url,
    number,
    branch,
    stats: {
      commits: commitsOf(task).length,
      files: files.length,
      additions: lineTotal(files, "additions") ?? 0,
      deletions: lineTotal(files, "deletions") ?? 0,
    },
  })
  onChange()
  return { done: true, url, number }
}
