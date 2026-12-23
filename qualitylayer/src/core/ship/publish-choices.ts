// What Create pull request starts from before anyone changes it: whether there is a request to create,
// its target, draft state, reviewers and public text, and the steps still to take. The App's sheet and
// `ship create` read the same answers.

import type { TaskDetail } from "../../server/api.ts"
import { proseLines } from "../docs/rules/types.ts"
import type { PublishStep } from "./publish.ts"
import type { PublishFacts } from "./publish-facts.ts"

/** The steps the click takes for these facts: only what is still to do, and only where it can go. */
export function stepsOf(facts: PublishFacts): PublishStep[] {
  const create = facts.how === "create"
  return [
    ...(facts.files.length > 0 ? (["commit"] as const) : []),
    ...(facts.remote && !facts.pushed ? (["push"] as const) : []),
    ...(create ? (["create"] as const) : []),
  ]
}

// The server exports a reader's description. Older App data and pasted Markdown may still hold private sections.
export function publicDescription(markdown: string) {
  const prose = new Set(proseLines(markdown).map((line) => line.line))
  const lines = []
  for (const [index, line] of markdown.split(/\r?\n/).entries()) {
    if (prose.has(index + 1) && /^##\s+Ship\s*#*$/i.test(line.trim())) break
    lines.push(line)
  }
  return lines
    .join("\n")
    .replace(/<!--\s*ql:ship\s*-->[\s\S]*?(?:<!--\s*\/ql:ship\s*-->|$)/gi, "")
    .replace(/<!--\s*\/?ql:[\s\S]*?-->/gi, "")
    .trim()
}

export function wordCount(body: string) {
  return body.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length
}

function publishAttemptFor(task: Pick<TaskDetail, "factoryRun">) {
  return task.factoryRun?.attempts?.findLast((a) => a.gates.some((g) => g.kind === "publish"))
}

export function factoryApproved(task: Pick<TaskDetail, "factoryRun">) {
  const attempt = publishAttemptFor(task)
  return (
    attempt?.gates.some((g) => g.kind === "approve" && g.state === "approved") &&
    attempt.gates.some((g) => g.kind === "publish" && g.state === "pending")
  )
}

export function defaultTargetBranch(task: Pick<TaskDetail, "factoryRun" | "landing">) {
  const target = task.factoryRun?.pinnedSpec.pr?.target
  const resolved =
    typeof target === "object" ? task.factoryRun?.parameters?.[target.param]?.value : target
  return typeof resolved === "string" && resolved.trim()
    ? resolved.trim()
    : task.factoryRun?.pinnedSpec.baseBranch || task.landing?.base || "main"
}

/** Whether there is a request to create: none is open or merged, and there is a change to publish. */
export function canCreatePullRequest(
  task: Pick<TaskDetail, "factoryRun" | "landing" | "pullRequest">,
): boolean {
  const gate = publishAttemptFor(task)?.gates.find((g) => g.kind === "publish")
  const landing = task.landing
  // A commit straight on the base has no branch to open a request from: it ends with a push.
  const onBase =
    landing?.state === "landing" &&
    landing.branch === landing.base &&
    landing.uncommitted === undefined
  const request = task.pullRequest?.state
  const requested = gate?.state === "done" || request === "open" || request === "merged"
  const nothingLeft =
    landing?.state === "landed" ||
    landing?.unchanged === true ||
    landing?.uncommitted?.gone === true
  return !requested && !nothingLeft && !onBase
}

export function configuredReviewersOf(task: Pick<TaskDetail, "factoryRun" | "me">): string[] {
  const configured = task.factoryRun?.pinnedSpec.pr?.reviewers?.assign ?? []
  const own = [task.me.name || task.me.email, task.me.email].map((name) =>
    (name ?? "").trim().toLowerCase(),
  )
  const seen = new Set(own)
  const out: string[] = []
  for (const reviewer of configured) {
    const clean = reviewer.trim()
    if (!clean || seen.has(clean.toLowerCase())) continue
    seen.add(clean.toLowerCase())
    out.push(clean)
  }
  return out
}

/** Whether the request starts as a draft, and whether the factory leaves no choice about it. */
export function draftFirst(task: Pick<TaskDetail, "factoryRun" | "prPolicy">): {
  draft: boolean
  locked: boolean
} {
  const policy = task.factoryRun?.pinnedSpec.pr
  const locked = typeof policy?.mode === "string"
  return {
    locked,
    draft: locked ? policy?.mode === "draft" : (task.prPolicy?.draft ?? policy?.draft ?? true),
  }
}
