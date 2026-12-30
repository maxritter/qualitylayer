import type { Ctx } from "../../ctx.ts"
import type { PullRequestView } from "../review/summary.ts"
import type { Task } from "../task/store.ts"
import {
  checkRunId,
  type GhCheck,
  type PrCheck,
  type PrReviewer,
  type PrReviewerState,
  type PrStats,
  type PullRequestRecord,
} from "./pr-record.ts"
import { run } from "./pull-request-run.ts"

export const FIELDS =
  "number,title,body,url,state,isDraft,headRefName,headRefOid,baseRefName,createdAt,reviewDecision,mergedAt,closedAt,mergeCommit,statusCheckRollup,reviewRequests,latestReviews,mergeable,commits,changedFiles,additions,deletions"

export type GhPull = {
  number: number
  title: string
  body?: string
  url: string
  state: string
  isDraft?: boolean
  headRefName?: string
  headRefOid?: string
  createdAt?: string
  baseRefName?: string
  reviewDecision?: string | null
  statusCheckRollup?: GhCheck[]
  /** People (or teams) asked to review who have not reviewed since. */
  reviewRequests?: { login?: string; name?: string; slug?: string }[]
  /** The latest review of each person who reviewed. */
  latestReviews?: { id?: string; author?: { login?: string } | null; state?: string }[]
  /** GitHub's merge verdict: CONFLICTING when the branch cannot merge into its base as it is. */
  mergeable?: string
  mergeCommit?: { oid?: string } | null
  /** Bitbucket's reasons for not merging yet; GitHub gives none. */
  vetoes?: string[]
  commits?: unknown[]
  changedFiles?: number
  additions?: number
  deletions?: number
}

/**
 * A pull request `gh` found for the branch that was opened before the task began belongs to an
 * earlier change: a long-lived branch such as `dev` keeps answering with one merged months ago.
 */
export function beforeTask(pull: GhPull, task: Pick<Task, "created">): boolean {
  const opened = pull.createdAt === undefined ? Number.NaN : Date.parse(pull.createdAt)
  return task.created > 0 && Number.isFinite(opened) && opened < task.created
}

const FAILING_OUTCOMES = new Set(["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED"])
const RUNNING_OUTCOMES = new Set(["PENDING", "EXPECTED"])

const checkOutcome = (c: { status?: string; conclusion?: string; state?: string }) =>
  (c.conclusion ?? c.state ?? "").toUpperCase()

function checksOf(rollup: GhPull["statusCheckRollup"]): string {
  const checks = rollup ?? []
  if (checks.length === 0) return "no checks"
  const failing = checks.filter((c) => FAILING_OUTCOMES.has(checkOutcome(c)))
  const running = checks.filter((c) => {
    const out = checkOutcome(c)
    return out === "" || RUNNING_OUTCOMES.has(out)
  })
  const word = (n: number) => `${n} ${n === 1 ? "check" : "checks"}`
  if (failing.length > 0) return `${word(failing.length)} failing`
  if (running.length > 0) return `${word(running.length)} running`
  return `${word(checks.length)} passing`
}

export function viewOf(pull: GhPull, branch: string): PullRequestView {
  const state = pull.state.toUpperCase()
  return {
    number: pull.number,
    title: pull.title,
    url: pull.url,
    state:
      state === "MERGED"
        ? "merged"
        : state === "CLOSED"
          ? "closed"
          : pull.isDraft
            ? "draft"
            : "open",
    checks: checksOf(pull.statusCheckRollup),
    branch: pull.headRefName ?? branch,
    ...(pull.headRefOid !== undefined
      ? {
          head: pull.headRefOid,
          failingChecks: (pull.statusCheckRollup ?? [])
            .filter((c) => FAILING_OUTCOMES.has(checkOutcome(c)))
            .map((c) => c.name ?? c.context ?? "unnamed check"),
        }
      : {}),
  }
}

export const stateOf = (pull: GhPull): PullRequestRecord["state"] => {
  const state = pull.state.toUpperCase()
  return state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : "open"
}

/** The id of the review that asked for changes (the last of them when several people did); none when nobody did. */
export const changesReviewOf = (pull: GhPull): string | undefined =>
  (pull.latestReviews ?? [])
    .filter((review) => (review.state ?? "").toUpperCase() === "CHANGES_REQUESTED")
    .map((review) => review.id)
    .filter((id): id is string => typeof id === "string" && id !== "")
    .at(-1)

const REVIEWER_STATES: Record<string, PrReviewerState> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes",
  COMMENTED: "commented",
  DISMISSED: "dismissed",
}

/** Who was asked and who reviewed, one entry per person: a person asked again is asked, not what they said before. */
export function reviewersOf(pull: GhPull): PrReviewer[] {
  const people = new Map<string, PrReviewerState>()
  for (const review of pull.latestReviews ?? []) {
    const name = review.author?.login
    const state = REVIEWER_STATES[(review.state ?? "").toUpperCase()]
    if (name !== undefined && name !== "" && state !== undefined) people.set(name, state)
  }
  for (const request of pull.reviewRequests ?? []) {
    const name = request.login || request.name || request.slug
    if (name) people.set(name, "asked")
  }
  return [...people].map(([name, state]) => ({ name, state }))
}

export function statsOf(pull: GhPull): PrStats | null {
  const { changedFiles: files, additions, deletions } = pull
  if (!Array.isArray(pull.commits)) return null
  return typeof files === "number" && typeof additions === "number" && typeof deletions === "number"
    ? { commits: pull.commits.length, files, additions, deletions }
    : null
}

/** What a check run's output says in one line: its title, unless that is only the check's name, else the first line of its summary. */
function outputLine(name: string, output: { title?: unknown; summary?: unknown }): string {
  const title = typeof output.title === "string" ? output.title.trim() : ""
  if (title !== "" && title.toLowerCase() !== name.toLowerCase()) return title.slice(0, 200)
  const summary = typeof output.summary === "string" ? output.summary : ""
  const line = summary
    .split("\n")
    .map((l) => l.replace(/^[\s#>*_`-]+/, "").trim())
    .find((l) => l !== "")
  return (line ?? "").slice(0, 200)
}

async function fetchCheckRunSummary(
  ctx: Ctx,
  repoRoot: string,
  endpoint: string,
  name: string,
): Promise<string> {
  const asked = await run(ctx, repoRoot, ["gh", "api", endpoint])
  if (asked === null || asked.code !== 0) return ""
  try {
    const answer = JSON.parse(asked.stdout) as { output?: { title?: unknown; summary?: unknown } }
    return outputLine(name, answer.output ?? {})
  } catch {
    // an unreadable answer is as good as none
    return ""
  }
}

/**
 * The failed checks with what their run says of them. Each check run is asked once: a check that
 * failed at the same address as in the last record keeps what it had, and a run GitHub gave no
 * output for (or could not be read) keeps an empty note, so it is not asked again.
 */
export async function withRunOutput(
  ctx: Ctx,
  task: Task,
  url: string,
  checks: PrCheck[],
  earlier: PrCheck[],
): Promise<PrCheck[]> {
  const where = url.match(/^https:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/\d+/)
  const out: PrCheck[] = []
  for (const check of checks) {
    const id = check.result === "failed" ? checkRunId(check.detail) : null
    if (id === null || where === null) {
      out.push(check)
      continue
    }
    const known = earlier.find((c) => c.name === check.name && c.detail === check.detail)
    if (known?.summary !== undefined) {
      out.push({ ...check, summary: known.summary })
      continue
    }
    const summary = await fetchCheckRunSummary(
      ctx,
      task.repoRoot,
      `repos/${where[1]}/${where[2]}/check-runs/${id}`,
      check.name,
    )
    out.push({ ...check, summary })
  }
  return out
}
