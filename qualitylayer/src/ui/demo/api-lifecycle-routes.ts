// Task mutations, review threads, landing, and archiving routes for the demo API (api.ts).

import { reviewComments } from "../../core/review/comments.ts"
import type { Api, TaskDetail } from "../api.ts"
import { clone } from "./api-config.ts"
import { answerInDemo } from "./api-docs-comments.ts"
import { applyPublishStep, demoPublishFacts } from "./publish.ts"
import type { StoryPath } from "./story-path.ts"

export type DemoLifecycleDeps = {
  get: (id: string) => TaskDetail
  tasks: () => TaskDetail[]
  setTasks: (next: TaskDetail[]) => void
  onChange: () => void
  nextId: () => number
  gate: Api["gate"]
  path: StoryPath
}

const LANDING_PATCH = [
  "diff --git a/src/usage/empty-state.tsx b/src/usage/empty-state.tsx",
  "--- a/src/usage/empty-state.tsx",
  "+++ b/src/usage/empty-state.tsx",
  "@@ -3,3 +3,3 @@",
  " export function EmptyState() {",
  "-  return <p>Nothing here</p>",
  "+  return <p>No usage yet</p>",
  " }",
  "",
].join("\n")

function applyFinding(
  task: TaskDetail,
  findingId: string,
  body: Parameters<Api["finding"]>[2],
  onChange: () => void,
) {
  task.findings = (task.findings ?? []).map((f) =>
    f.id === findingId
      ? {
          ...f,
          disposition: {
            kind: body.kind,
            ...(body.reason ? { reason: body.reason } : {}),
            at: Date.now(),
          },
        }
      : f,
  )
  onChange()
  return clone(task.findings)
}

function appendReviewThread(
  task: TaskDetail,
  action: Parameters<Api["review"]>[1],
  nextId: () => number,
  onChange: () => void,
) {
  if (action.t !== "thread") return { review: null }
  if (action.thread && task.comments.some((comment) => comment.thread?.id === action.thread))
    return { review: null }
  const at = Date.now()
  task.comments.push(
    ...reviewComments({
      threads: [
        {
          id: action.thread ?? `demo-review-${nextId()}`,
          anchor: action.anchor,
          messages: [{ id: `d${nextId()}`, by: task.me.name, at, text: action.text, src: "me" }],
          state: "open",
          created: at,
          by: task.me.name,
          src: "me",
        },
      ],
    }),
  )
  onChange()
  return { review: null }
}

function applyPushFix(task: TaskDetail, onChange: () => void) {
  const life = task.pullRequest
  if (life === undefined) throw new Error("This task has no pull request to push a fix to.")
  const { fix: _pushed, ...rest } = life
  task.pullRequest = {
    ...rest,
    checks: life.checks.map((c) =>
      c.result === "failed" ? { ...c, result: "running", detail: "in progress" } : c,
    ),
    waiting: { ...life.waiting, failing: 0, fixReady: false },
  }
  onChange()
  return { pushed: true as const, branch: life.branch, pullRequest: task.pullRequest }
}

function applyProfile(
  task: TaskDetail,
  profile: Parameters<Api["putProfile"]>[1],
  onChange: () => void,
) {
  const words = (task.overrides ?? []).filter((w) => w !== "+small" && w !== "-small")
  task.overrides = [...words, profile === "small" ? "+small" : "-small"]
  const intake = task.intake
    ? {
        ...task.intake,
        pick: profile,
        chosen: true,
        reason:
          profile === "small"
            ? task.intake.reason
            : "You chose the full workflow. The change fits a small one.",
      }
    : null
  task.intake = intake
  onChange()
  return { intake }
}

function readLandingDiff(task: TaskDetail) {
  const landing = task.landing
  const from = landing?.approvedHead ?? ""
  const to = landing?.since[0]?.sha ?? from
  if (to === from) return { from, to, files: [], patch: "", truncated: false }
  return {
    from,
    to,
    files: [{ path: "src/usage/empty-state.tsx", added: 1, removed: 1 }],
    patch: LANDING_PATCH,
    truncated: false,
  }
}

function applyMarkMerged(task: TaskDetail, onChange: () => void) {
  if (!task.landing) throw new Error("This task has no approved change to mark as merged.")
  task.landing = { ...task.landing, state: "landed", how: "person", at: Date.now(), since: [] }
  onChange()
  return task.landing
}

function applyApproveChange(task: TaskDetail, sha: string, onChange: () => void) {
  if (task.landing?.state !== "landing")
    throw new Error("This task has no approved change waiting.")
  task.landing = { ...task.landing, approvedHead: sha, since: [] }
  onChange()
  return task.landing
}

function applyLeavePullRequest(task: TaskDetail, onChange: () => void) {
  const life = task.pullRequest
  if (life === undefined) throw new Error("This task has no open pull request.")
  task.pullRequest = {
    ...life,
    waiting: { ...life.waiting, threads: 0, failing: 0, changes: false, left: true },
  }
  onChange()
  return { left: true as const, pullRequest: task.pullRequest }
}

/** *Hand to agent*: a held thread waits in Your turn from now; a held comment leaves the card. */
function applyHandThread(task: TaskDetail, thread: string, onChange: () => void) {
  const life = task.pullRequest
  if (life?.remarks?.some((remark) => remark.id === thread && remark.outside === true)) {
    const now = Date.now()
    task.pullRequest = {
      ...life,
      remarks: life.remarks.map((remark) =>
        remark.id === thread
          ? { id: remark.id, by: remark.by, at: remark.at, handed: now }
          : remark,
      ),
    }
    onChange()
    return { handed: true as const, pullRequest: task.pullRequest }
  }
  const row = life?.threads.find((t) => t.id === thread)
  if (life === undefined || row === undefined)
    throw new Error(`The pull request has no unresolved thread "${thread}" held for you.`)
  if (row.outside === true) {
    const now = Date.now()
    const ids = [...life.waiting.threadIds, thread]
    task.pullRequest = {
      ...life,
      threads: life.threads.map((t) => (t.id === thread ? { ...ordinary(t), handed: now } : t)),
      waiting: {
        ...life.waiting,
        threads: ids.length,
        threadIds: ids,
        left: false,
        since: life.waiting.since ?? now,
      },
    }
    onChange()
  }
  return { handed: true as const, pullRequest: task.pullRequest ?? null }
}

const ordinary = <T extends { outside?: true; heldComments?: string[]; heldBy?: string }>({
  outside: _held,
  heldComments: _ids,
  heldBy: _by,
  ...row
}: T) => row

function applyDeleteTask(deps: DemoLifecycleDeps, id: string) {
  const task = deps.get(id)
  if (!task.archived) throw new Error("Archive the task before deleting it.")
  deps.setTasks(deps.tasks().filter((t) => t.id !== id))
  deps.onChange()
  return { plan: null, disposition: { created: task.created, runs: [] } }
}

export function buildLifecycleRoutes(deps: DemoLifecycleDeps) {
  const { get, onChange, nextId } = deps
  return {
    finding: async (id: string, findingId: string, body: Parameters<Api["finding"]>[2]) =>
      applyFinding(get(id), findingId, body, onChange),
    // The demo posts nothing: the comment reads as posted, linked to its pull request.
    postReviewComment: async (id: string) => {
      const task = get(id)
      const record = task.reviewOnly?.record
      if (!record?.comment || record.source.kind !== "pull-request")
        throw new Error("This review has no comment to post.")
      record.comment = { ...record.comment, posted: record.source.url }
      onChange()
      return record.source.url
    },
    anotherReview: async (id: string, file: string | null) => {
      const task = get(id)
      const run = {
        id: String(Date.now()),
        by: "Codex",
        model: "gpt-6.3-astra",
        ...(file !== null ? { file } : {}),
        state: "done" as const,
        started: Date.now(),
        ended: Date.now(),
      }
      task.anotherReviews = [...(task.anotherReviews ?? []), run]
      onChange()
      return clone(run)
    },
    askAgain: async (id: string, commentId: string) => {
      const task = get(id)
      task.comments = task.comments.map((c) => {
        if (c.id !== commentId) return c
        const { noAnswer: _gone, ...rest } = c
        return rest
      })
      answerInDemo(task, commentId, onChange)
      onChange()
      return clone(task.comments)
    },
    buildComment: async (
      id: string,
      anchor: Parameters<Api["buildComment"]>[1],
      remark: string,
    ) => {
      const task = get(id)
      const comment = {
        id: `demo-build-${Date.now()}`,
        doc: "build",
        quote: anchor.quote ?? "",
        remark,
        created: Date.now(),
        build: anchor,
      }
      task.comments = [...task.comments, comment]
      onChange()
      return { comment: clone(comment) }
    },
    documentComment: async (
      id: string,
      { doc, quote, remark }: Parameters<Api["documentComment"]>[1],
    ) => {
      const task = get(id)
      const comment = { id: `demo-doc-${Date.now()}`, doc, quote, remark, created: Date.now() }
      task.comments = [...task.comments, comment]
      onChange()
      return { thread: clone(comment) }
    },
    answerItem: async (_id: string, body: Parameters<Api["answerItem"]>[1]) => {
      onChange()
      return { answered: body.kind }
    },
    review: async (id: string, action: Parameters<Api["review"]>[1]) =>
      appendReviewThread(get(id), action, nextId, onChange),
    needSet: async (id: string, need: string, note: string) => {
      const found = get(id).live?.needs.find((n) => n.for === need)
      if (found === undefined) throw new Error(`no need is recorded for ${need}`)
      found.state = "set"
      found.set = { at: Date.now(), note }
      onChange()
      return found
    },
    pushFix: async (id: string) => applyPushFix(get(id), onChange),
    publishFacts: async (id: string) => demoPublishFacts(get(id)),
    publishStep: async (...[id, step, input]: Parameters<NonNullable<Api["publishStep"]>>) =>
      applyPublishStep(get(id), step, input, onChange, deps.path),
    markMerged: async (id: string) => applyMarkMerged(get(id), onChange),
    landingDiff: async (id: string) => readLandingDiff(get(id)),
    approveChange: async (id: string, sha: string) => applyApproveChange(get(id), sha, onChange),
    leavePullRequest: async (id: string) => applyLeavePullRequest(get(id), onChange),
    handPullRequestThread: async (id: string, thread: string) =>
      applyHandThread(get(id), thread, onChange),
    buildHere: async (id: string, body: Parameters<Api["buildHere"]>[1]) =>
      deps.gate(id, "approved", body.remark, body.gateId),
    start: async (id: string, choice: Parameters<Api["start"]>[1]) => {
      get(id)
      return { ...choice, at: Date.now() }
    },
    archive: async (id: string, archived: boolean) => {
      const task = get(id)
      task.archived = archived
      task.archivedAt = archived ? Date.now() : undefined
      onChange()
      return { archived, disposition: { created: task.created, runs: [] } }
    },
    putProfile: async (id: string, profile: Parameters<Api["putProfile"]>[1]) =>
      applyProfile(get(id), profile, onChange),
    viewing: async (): Promise<undefined> => undefined,
    openFile: async (_id: string, _file: string, how?: string): Promise<undefined> => {
      if (how !== "folder") throw new Error("The demo has no files on your computer.")
      return undefined
    },
    openIn: async () => {
      throw new Error("The demo has no files on your computer.")
    },
    deleteTask: async (id: string) => applyDeleteTask(deps, id),
    find: async (query: string) =>
      deps
        .tasks()
        .filter((t) => `${t.title} ${t.projectName}`.toLowerCase().includes(query.toLowerCase()))
        .map((t) => ({
          id: t.id,
          task: t.id,
          title: t.title,
          projectName: t.projectName,
          status: t.stage,
          readonly: t.archived,
        })),
  }
}
