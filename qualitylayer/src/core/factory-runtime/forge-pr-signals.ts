// What one listed pull request says now, and what differs from the cursor kept for it.

import { createHash } from "node:crypto"
import type { AutomationPolicy } from "../../factory-contracts.ts"
import type { CommandRunner, ForgeKind } from "./forge-command.ts"

type Build = "failed" | "passed" | "pending" | "unknown"
export type PrRow = Record<string, unknown>
/** One forge's list as it was asked for. */
export type DeltaRequest = {
  repoRoot: string
  forge: ForgeKind
  run: CommandRunner
  repository?: string
  delta?: AutomationPolicy["delta"]
  authoredByMe?: boolean
}

/** How `gh` and `bkt` are told which repository; none means the one of the checkout. */
export function repositoryArgs({ forge, repository }: DeltaRequest): string[] {
  if (!repository) return []
  if (forge === "github") return ["--repo", repository]
  const [project = "", name] = repository.split("/")
  return ["--project", project, "--repo", name ?? repository]
}

async function readJson({ repoRoot, run }: DeltaRequest, number: number, argv: string[]) {
  const result = await run(repoRoot, argv)
  if (result?.code !== 0) throw Error(`Could not read review or build state for PR #${number}`)
  return JSON.parse(result.stdout) as unknown
}

/** `gh pr list` leaves the comments on the code out, so they are read on their own. */
async function githubSignals(request: DeltaRequest, row: PrRow, number: number) {
  const builds = listedBuilds(row)
  const slug =
    request.repository ?? String(row.url ?? "").match(/^https:\/\/[^/]+\/([^/]+\/[^/]+)\//)?.[1]
  if (!slug || !/^[\w.-]+\/[\w.-]+$/.test(slug) || request.delta?.comments === false)
    return { comments: row.comments, builds }
  const onCode = await readJson(request, number, [
    "gh",
    "api",
    "--paginate",
    "--slurp",
    `repos/${slug}/pulls/${number}/comments`,
  ])
  return { comments: [row.comments, onCode], builds }
}

/** `bkt pr list` has neither comments nor builds. */
async function bitbucketSignals(request: DeltaRequest, row: PrRow, number: number) {
  const read = (what: "comments" | "checks") =>
    readJson(request, number, [
      "bkt",
      "pr",
      what,
      String(number),
      "--json",
      ...repositoryArgs(request),
    ])
  const { delta } = request
  return {
    comments: delta?.comments === false ? row.comments : await read("comments"),
    builds: delta?.builds === false ? listedBuilds(row) : await read("checks"),
  }
}

const listedBuilds = (row: PrRow): unknown => row.statusCheckRollup ?? row.builds ?? row.buildStatus

const fingerprint = (value: unknown): string =>
  createHash("sha256")
    .update(JSON.stringify(value ?? null))
    .digest("hex")
    .slice(0, 24)

/** The signals of one pull request with its new cursor, and which of them differ from the last one. */
export async function prSignals(
  request: DeltaRequest,
  row: PrRow,
  { number, headSha, prevHead }: { number: number; headSha: string; prevHead?: string },
) {
  const { comments, builds } =
    request.forge === "github"
      ? await githubSignals(request, row, number)
      : await bitbucketSignals(request, row, number)
  const approvals = row.reviewDecision ?? row.approvalState ?? row.reviewers
  const current = {
    heads: headSha,
    comments: fingerprint([comments, row.reviewComments, row.reviews]),
    builds: fingerprint(builds),
    approvals: fingerprint([approvals, row.approvals, row.reviews]),
  }
  const previous: Record<string, string | undefined> = prevHead?.startsWith("{")
    ? JSON.parse(prevHead)
    : { heads: prevHead }
  const changes = (Object.keys(current) as (keyof typeof current)[]).filter(
    (k) => request.delta?.[k] !== false && previous[k] !== current[k],
  )
  return {
    cursor: JSON.stringify(current),
    changes,
    build: buildState(builds),
    approval: typeof approvals === "string" ? approvals : "unknown",
    reviewComments: recentComments([comments, row.reviewComments, row.reviews]),
  }
}

function recentComments(raw: unknown[]): string[] {
  const texts: string[] = []
  for (const value of raw.flat(4)) {
    if (!value || typeof value !== "object") continue
    const item = value as Record<string, unknown>
    const text = item.body ?? item.text
    if (typeof text === "string" && text.trim()) texts.push(text.slice(0, 1000))
  }
  return texts.slice(-5)
}

function buildState(raw: unknown): Build {
  const list = Array.isArray(raw) ? raw : [raw]
  const states = list
    .map((v) => (typeof v === "string" ? v : v?.conclusion || v?.state || v?.status || ""))
    .map((s) => String(s).toUpperCase())
  if (states.some((s) => ["FAILURE", "FAILED", "ERROR", "CANCELLED", "TIMED_OUT"].includes(s)))
    return "failed"
  if (
    states.length &&
    states.every((s) => ["SUCCESS", "SUCCESSFUL", "PASSED", "SKIPPED", "NEUTRAL"].includes(s))
  )
    return "passed"
  return states.some(Boolean) ? "pending" : "unknown"
}
