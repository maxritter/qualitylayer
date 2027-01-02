// `ship status`: what the App's Create pull request sheet would do for a task, or the request it has.

import { unreadWords } from "../../core/ship/pr-address.ts"
import type { PublishStep } from "../../core/ship/publish.ts"
import {
  canCreatePullRequest,
  configuredReviewersOf,
  defaultTargetBranch,
  draftFirst,
  handOverWords,
  laterWords,
  requestPage,
  stepsOf,
  thereWords,
  unsureWords,
} from "../../core/ship/publish-choices.ts"
import { type PublishFacts, publishFacts } from "../../core/ship/publish-facts.ts"
import type { Task } from "../../core/task/store.ts"
import { titleInFull } from "../../core/task/store-title.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { type TaskDetail, taskDetail } from "../../server/api.ts"
import { requireOwnTask, strictArgs } from "./shared.ts"

export const SHIP_STATUS_USAGE = "qualitylayer ship status"

/** The session's own task, or the `part` of it, open or approved, with what the App's page of it reads. */
export async function shownTask(
  ctx: Ctx,
  part?: Task,
): Promise<Result<{ task: Task; detail: TaskDetail }>> {
  const task = part ? ok(part) : await requireOwnTask(ctx)
  if (!task.ok) return task
  const detail = await taskDetail(ctx, `${task.data.repoId}~${task.data.slug}`)
  return detail.ok ? ok({ task: task.data, detail: detail.data }) : detail
}

export async function shipStatusCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, SHIP_STATUS_USAGE, { max: 0 })
  if (!parsed.ok) return parsed
  const shown = await shownTask(ctx)
  if (!shown.ok) return shown
  const { task, detail } = shown.data
  const parts = [openedRequest(detail), landed(detail), await toCreate(ctx, task, detail)]
  return {
    ok: true,
    data: Object.assign({ task: task.slug }, ...parts.map(({ data }) => data)),
    terminalText: parts.flatMap(({ lines }) => lines).join("\n") || "There is nothing to ship yet.",
  }
}

/** One part of the status: its fields for a script and its lines for a reader. */
type Part = { data: Record<string, unknown>; lines: string[] }
const NOTHING: Part = { data: {}, lines: [] }

/** The request without what people wrote on it: `pr read` gives that, and holds back strangers' words. */
function openedRequest({ pullRequest }: TaskDetail): Part {
  if (!pullRequest) return NOTHING
  const { url, number, state, branch, base, checks, changesRequested, waiting } = pullRequest
  const { followed, hold, mergeAfter } = pullRequest
  // Nothing is known of a request nobody reads but its address, so nothing else is said of it.
  if (url !== "" && !followed)
    return {
      data: { pull_request: { url, number, branch, read: false } },
      lines: [unreadWords(url)],
    }
  return {
    data: {
      pull_request: {
        ...{ url, number, state, branch, base, checks, changesRequested, waiting },
        ...(hold ? { hold } : {}),
        ...(mergeAfter ? { merges_after: mergeAfter } : {}),
      },
    },
    lines: [
      `Pull request #${number} is ${state}: ${url}`,
      ...(hold ? [`On hold: ${hold.reason}`] : []),
      ...(mergeAfter ? [`It merges after ${mergeAfter}.`] : []),
    ],
  }
}

function landed({ landing }: TaskDetail): Part {
  if (!landing) return NOTHING
  return { data: { landing }, lines: [landing.state === "landed" ? "Merged." : "Not merged yet."] }
}

async function toCreate(ctx: Ctx, task: Task, detail: TaskDetail): Promise<Part> {
  if (!canCreatePullRequest(detail)) return NOTHING
  const facts = await publishFacts(ctx, task, { ask: true })
  if (!facts.ok) return { data: { message: facts.error.message }, lines: [facts.error.message] }
  const create = createOf(detail, facts.data)
  return { data: { create }, lines: createLines(create) }
}

const createOf = (detail: TaskDetail, facts: PublishFacts) => ({
  steps: stepsOf(facts),
  title: titleInFull(detail.title, detail.request ?? ""),
  target: defaultTargetBranch(detail),
  draft: draftFirst(detail).draft,
  reviewers: configuredReviewersOf(detail),
  ...facts,
})

function createLines(
  create: PublishFacts & { steps: PublishStep[]; target: string; draft: boolean },
): string[] {
  const { steps, branch, target, pushTo, files, others, draft, blocked, later, pictured } = create
  const to = pushTo.length > 0 ? ` on ${pushTo.join(" and ")}` : ""
  const there = create.there && thereWords(create.there, branch, create.destination.host)
  const page = create.how === "copy" ? requestPage(create, target) : null
  return [
    steps.length > 0
      ? `ship create would ${steps.join(", ")}: ${branch} into ${target}${to}${draft ? ", as a draft" : ""}`
      : `${branch} is at the approved commit${to}: nothing is left to commit or push.`,
    ...files.map(({ path, status }) => `  ${status}  ${path}`),
    ...(create.secrets ? [`${create.secrets}.`] : []),
    ...(create.unsure ? [unsureWords(create.unsure)] : []),
    ...(there ? [there] : []),
    ...(pictured
      ? [
          "Screenshots, on a branch of their own (pr-assets/…), which everyone who reads the repository can see; --no-screenshots leaves them out:",
          ...pictured.pictures.map(({ file, label }) => `  ${file}  ${label}`),
        ]
      : []),
    ...(others.length > 0 ? [`Left alone: ${others.join(", ")}`] : []),
    ...(create.how === "copy" ? [handOverWords(create)] : []),
    ...(page === null ? [] : [`The page: ${page}`]),
    ...(later ? [laterWords(later.commits.length)] : []),
    ...(blocked ? [blocked.why] : []),
  ]
}
