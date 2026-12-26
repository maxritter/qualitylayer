// Zero-token read-only delta adapter for inbound PR automation triggers (`gh` or `bkt`).

import type { AutomationPolicy } from "../../factory-contracts.ts"
import { type CommandRunner, defaultCommandRunner, type ForgeKind } from "./forge-command.ts"
import { type DeltaRequest, type PrRow, prSignals, repositoryArgs } from "./forge-pr-signals.ts"

export type PrDeltaItem = {
  forge: ForgeKind
  repository: string
  number: number
  title: string
  headSha: string
  baseBranch: string
  headBranch: string
  author: string
  state: "open" | "merged" | "closed"
  updatedAt: string
  own?: boolean
  build?: "failed" | "passed" | "pending" | "unknown"
  approval?: string
  changes?: string[]
  reviewComments?: string[]
  eventKind: "opened" | "updated" | "review-requested" | "checks-failed"
}

/** The command that lists a forge's open pull requests. */
function listArgv(request: DeltaRequest): string[] {
  const { forge, authoredByMe } = request
  const args = repositoryArgs(request)
  if (forge === "bitbucket")
    return [
      "bkt",
      "pr",
      "list",
      "--state",
      "OPEN",
      "--limit",
      "0",
      "--json",
      ...args,
      ...(authoredByMe ? ["--mine"] : []),
    ]
  return [
    "gh",
    "pr",
    "list",
    "--state",
    "open",
    ...(authoredByMe ? ["--author", "@me"] : []),
    "--json",
    "number,title,headRefOid,baseRefName,headRefName,author,updatedAt,url,comments,reviews,reviewDecision,statusCheckRollup",
    "--limit",
    "1000",
    ...args,
  ]
}

type Listed = { ok: true; rows: unknown[] } | { ok: false; message: string }

async function listOpenPrs(request: DeltaRequest): Promise<Listed> {
  const { repoRoot, forge, run } = request
  const res = await run(repoRoot, listArgv(request))
  if (res?.code !== 0)
    return { ok: false, message: res?.stderr.trim() || `Could not list ${forge} PRs.` }
  let parsed: unknown
  try {
    parsed = JSON.parse(res.stdout)
  } catch {
    return { ok: false, message: `Invalid JSON from ${forge} PR list.` }
  }
  const rows = Array.isArray(parsed) ? parsed : (parsed as { values?: unknown[] } | null)?.values
  return Array.isArray(rows)
    ? { ok: true, rows }
    : { ok: false, message: "Missing pull request list." }
}

/** Whether a listed pull request is the person's own. */
function ownership({ repoRoot, forge, run, authoredByMe }: DeltaRequest) {
  // `gh pr list` does not say which requests are the person's own, so their login is read once.
  let me: string | null | undefined
  return async (row: PrRow, author: string): Promise<boolean> => {
    if (authoredByMe === true) return true
    const viewer = (row.author as { isViewer?: boolean } | undefined)?.isViewer
    if (viewer !== undefined || forge !== "github") return viewer === true
    if (me === undefined) {
      const said = await run(repoRoot, ["gh", "api", "user", "--jq", ".login"])
      me = said?.code === 0 ? said.stdout.trim() || null : null
    }
    return me !== null && author === me
  }
}

const textOr = (value: unknown, fallback: string): string =>
  typeof value === "string" ? value : fallback

/** The number of a listed pull request; null for a row that is none. */
function prNumber(row: PrRow): number | null {
  const number = typeof row.number === "number" ? row.number : Number(row.id ?? 0)
  return Number.isSafeInteger(number) && number > 0 ? number : null
}

/** GitHub names the head commit itself, Bitbucket the branch it is on. */
const headShaOf = (row: PrRow): string =>
  textOr(
    row.headRefOid,
    textOr((row.fromRef as { latestCommit?: unknown } | undefined)?.latestCommit, ""),
  )

/** The author's login, or the plain name a forge gives instead. */
const authorOf = (row: PrRow): string =>
  textOr((row.author as { login?: unknown } | undefined)?.login, textOr(row.author, "unknown"))

const repositoryOf = (row: PrRow): string =>
  textOr(row.url, "").match(/^https:\/\/[^/]+\/([^/]+\/[^/]+)/)?.[1] ?? "local"

function eventKindOf(
  build: PrDeltaItem["build"],
  changes: readonly string[],
  prevHead: string | undefined,
): PrDeltaItem["eventKind"] {
  if (build === "failed" && changes.includes("builds")) return "checks-failed"
  return prevHead === undefined ? "opened" : "updated"
}

/**
 * Zero-token read-only PR delta fetch for inbound factory automations (`gh` or `bkt`).
 * Compare selected head, review, build and approval signals against per-PR cursors.
 */
export async function fetchForgePrDelta(
  repoRoot: string,
  forge: ForgeKind,
  options: {
    repository?: string
    delta?: AutomationPolicy["delta"]
    authoredByMe?: boolean
    knownHeads?: Readonly<Record<string, string>>
  } = {},
  run: CommandRunner = defaultCommandRunner,
): Promise<
  { ok: true; items: PrDeltaItem[]; heads: Record<string, string> } | { ok: false; message: string }
> {
  const { knownHeads, ...asked } = options
  const request: DeltaRequest = { repoRoot, forge, run, ...asked }
  const listed = await listOpenPrs(request)
  if (!listed.ok) return listed
  const isMine = ownership(request)
  const heads: Record<string, string> = Object.create(null)
  const items: PrDeltaItem[] = []
  for (const listedRow of listed.rows) {
    if (!listedRow || typeof listedRow !== "object") continue
    const row = listedRow as PrRow
    const number = prNumber(row)
    if (number === null) continue
    const headSha = headShaOf(row)
    const prevHead = knownHeads?.[String(number)]
    let signals: Awaited<ReturnType<typeof prSignals>>
    try {
      signals = await prSignals(request, row, { number, headSha, prevHead })
    } catch (error) {
      return { ok: false, message: String(error) }
    }
    const { cursor, changes, build, approval, reviewComments } = signals
    heads[String(number)] = cursor
    if (!changes.length) continue
    const author = authorOf(row)
    items.push({
      forge,
      repository: request.repository ?? repositoryOf(row),
      changes,
      reviewComments,
      build,
      approval,
      own: await isMine(row, author),
      number,
      title: textOr(row.title, `PR #${number}`),
      headSha,
      baseBranch: textOr(row.baseRefName, "main"),
      headBranch: textOr(row.headRefName, ""),
      author,
      state: "open",
      updatedAt: textOr(row.updatedAt, ""),
      eventKind: eventKindOf(build, changes, prevHead),
    })
  }
  return { ok: true, items, heads }
}
