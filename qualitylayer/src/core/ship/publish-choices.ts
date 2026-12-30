// What Create pull request starts from before anyone changes it: whether there is a request to create,
// its target, draft state, reviewers and public text, and the steps still to take. The App's sheet and
// `ship create` read the same answers.

import type { TaskDetail } from "../../server/api.ts"
import { proseLines } from "../docs/rules/types.ts"
import {
  type ReviewDestination,
  type ReviewProvider,
  requestForm,
} from "../integrations/review-destination.ts"
import { names } from "./commit-stopped.ts"
import type { PublishStep } from "./publish.ts"
import type { PublishFacts } from "./publish-facts.ts"
import type { There } from "./push-target.ts"

/** The steps the click takes for these facts: only what is still to do, and only where it can go. */
export function stepsOf(facts: PublishFacts): PublishStep[] {
  const create = facts.how === "create"
  return [
    ...(facts.files.length > 0 ? (["commit"] as const) : []),
    ...(facts.remote && !facts.pushed ? (["push"] as const) : []),
    ...(create ? (["create"] as const) : []),
  ]
}

/**
 * Where the person opens the request themselves: the form for this branch once it is in that very
 * repository, else the repository's page; null when the remote is no website.
 */
export function requestPage(
  { destination, pushTo, branch }: Pick<PublishFacts, "destination" | "pushTo" | "branch">,
  into: string,
): string | null {
  const there = pushTo.includes(`${destination.host}/${destination.project}`)
  return there ? requestForm(destination, branch, into) : destination.web
}

/** The command a person or their agent opens a request with on these hosts. */
const TOOLS: Partial<Record<ReviewProvider, string>> = { bitbucket: "bkt", gitlab: "glab" }

const byHandWords = ({ host, provider }: ReviewDestination): string => {
  const tool = TOOLS[provider]
  return `QualityLayer opens no requests on ${host}: open it there with the title and description${tool ? `, for example with \`${tool}\`` : ""}, or give the person the page.`
}

const KEEP_ADDRESS =
  'Then keep its address with the task: `qualitylayer ship create --opened <its address> --asked "<their exact words>"`.'

/** What is left where the App does not open the request, said outside the App. */
export const handOverWords = ({ why, destination }: PublishFacts): string =>
  destination.host === "" && why ? why : `${why ?? byHandWords(destination)} ${KEEP_ADDRESS}`

export const createCommand = (slug: string): string => `qualitylayer ship create --task ${slug}`

/**
 * What the agent runs when the person asks for the request, in words or by the choice in its dialog
 * (`picked`), and what that does on another host.
 */
export const requestWords = (
  slug: string,
  byHand: ReviewDestination | null,
  picked = false,
): string =>
  `run \`${createCommand(slug)}${picked ? "" : ' --asked "<their exact words>"'}\` now${
    byHand === null
      ? "."
      : `. It commits the approved files, pushes their branch to ${byHand.host}/${byHand.project} and returns the text and the page. ${byHandWords(byHand)} ${KEEP_ADDRESS}`
  }`

/** The branch on its host is not at the approved commit; null when it is, or is not there yet. */
export function thereWords(there: There, branch: string, host: string): string | null {
  if ("failed" in there) return `Git could not ask ${host || "the remote"} where ${branch} is.`
  return there.commit === null
    ? null
    : `${branch} on ${host || "the remote"} is at ${there.commit.slice(0, 7)}, not at the approved commit.`
}

/** Approved files that may hold more than this task's work, said before a commit takes them. */
export const unsureWords = (files: string[]): string =>
  `Not certain to be only this task's work: ${names(files)}. They were changed before the build began, or another task was at work here since.`

/** Commits made after the approval that the request leaves out. */
export const laterWords = (count: number): string =>
  count === 1
    ? "1 commit made after your approval stays here and is not in this request."
    : `${count} commits made after your approval stay here and are not in this request.`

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

type Publishing = Pick<TaskDetail, "factoryRun" | "landing" | "pullRequest">

/**
 * The open request does not show what was approved: its address was kept while the change was still
 * being built, and the approved files are in no commit or not pushed, or a factory's stage still
 * waits to publish.
 */
export function requestLacksChange(task: Publishing): boolean {
  if (task.pullRequest?.state !== "open") return false
  return (
    task.landing?.uncommitted !== undefined ||
    task.pullRequest.lacks === true ||
    factoryApproved(task) === true
  )
}

/** What the button is called that brings the approved change to its request. */
export const requestMove = (task: Publishing): string =>
  requestLacksChange(task) ? "Push to the pull request" : "Create pull request"

/** Whether something is left to publish: no request shows the approved change, and there is one. */
export function canCreatePullRequest(task: Publishing): boolean {
  const gate = publishAttemptFor(task)?.gates.find((g) => g.kind === "publish")
  const landing = task.landing
  // A commit straight on the base has no branch to open a request from: it ends with a push.
  const onBase =
    landing?.state === "landing" &&
    landing.branch === landing.base &&
    landing.uncommitted === undefined
  const request = task.pullRequest?.state
  const requested =
    gate?.state === "done" ||
    request === "merged" ||
    (request === "open" && !requestLacksChange(task))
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
