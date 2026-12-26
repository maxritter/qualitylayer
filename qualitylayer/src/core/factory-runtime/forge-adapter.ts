// Unified GitHub (`gh`) and Bitbucket (`bkt`) Pull Request adapter for factory runs.
// - Explicit readiness checks ("ready" | "missing-cli" | "missing-auth")
// - Strict separation of `Approve` from `pr.create` (verifies `approvedHeadDigest` before push/PR)
// - Reviewer assignment enforcing `excludeAuthor: true`
// - Zero-token read-only delta adapter for inbound PR automation triggers (forge-pr-delta.ts)

import type { Ctx } from "../../ctx.ts"
import { type CommandRunner, defaultCommandRunner, type ForgeKind } from "./forge-command.ts"
import { branchError, stripShip } from "./pull-request.ts"

export type { CommandRunner, ForgeKind } from "./forge-command.ts"
export { fetchForgePrDelta, type PrDeltaItem } from "./forge-pr-delta.ts"

export type ForgeReadiness = {
  forge: ForgeKind
  binary: "gh" | "bkt"
  status: "ready" | "missing-cli" | "missing-auth"
  account?: string
  remediation?: string
}

export type CreatePrInput = {
  repoRoot: string
  forge: ForgeKind
  baseBranch: string
  headBranch: string
  /** Current HEAD SHA must match `approvedHeadSha` before pushing or creating a PR! */
  approvedHeadSha: string
  title: string
  body: string
  draft: boolean
  reviewers?: readonly string[]
  authorLogin?: string
}

export type CreatePrResult =
  | {
      ok: true
      url: string
      number: number | null
      forge: ForgeKind
      assignedReviewers: string[]
    }
  | {
      ok: false
      code: "missing-cli" | "missing-auth" | "head-mismatch" | "failed"
      message: string
    }

/** Check local forge CLI availability and authentication without mutating repository state. */
export async function checkForgeReadiness(
  repoRoot: string,
  forge: ForgeKind,
  run: CommandRunner = defaultCommandRunner,
): Promise<ForgeReadiness> {
  const binary = forge === "bitbucket" ? "bkt" : "gh"
  const ver = await run(repoRoot, [binary, "--version"])
  if (ver === null || ver.code !== 0) {
    return {
      forge,
      binary,
      status: "missing-cli",
      remediation:
        forge === "bitbucket"
          ? "Install the Bitbucket CLI (`bkt`) and sign in with `bkt auth login`."
          : "Install the GitHub CLI (`gh`) and sign in with `gh auth login`.",
    }
  }
  const auth = await run(repoRoot, [binary, "auth", "status"])
  if (auth === null || auth.code !== 0) {
    return {
      forge,
      binary,
      status: "missing-auth",
      remediation:
        forge === "bitbucket"
          ? "Authenticate Bitbucket CLI with `bkt auth login`."
          : "Authenticate GitHub CLI with `gh auth login`.",
    }
  }
  const accountMatch = `${auth.stdout}\n${auth.stderr}`.match(
    /(?:Logged in to [^\s]+ account |as )([A-Za-z0-9._-]+)/i,
  )
  return {
    forge,
    binary,
    status: "ready",
    ...(accountMatch?.[1] ? { account: accountMatch[1] } : {}),
  }
}

/** Filter reviewers to strictly exclude the PR author (when `excludeAuthor: true`). */
export function filterReviewersExcludingAuthor(
  reviewers: readonly string[],
  authorLogin?: string,
): string[] {
  const authorLower = authorLogin?.trim().toLowerCase()
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of reviewers) {
    const trimmed = raw.trim()
    const key = trimmed.toLowerCase()
    if (!trimmed || seen.has(key) || (authorLower && key === authorLower)) continue
    seen.add(key)
    out.push(trimmed)
  }
  return out
}

/**
 * Create a pull request on GitHub (`gh`) or Bitbucket (`bkt`) from a branch that is already pushed,
 * and only while `HEAD` is still `approvedHeadSha`. Nothing is pushed here.
 */
export async function createForgePullRequest(
  ctx: Ctx,
  input: CreatePrInput,
  run: CommandRunner = defaultCommandRunner,
): Promise<CreatePrResult> {
  const invalid = branchError(input.headBranch, input.baseBranch)
  if (invalid) return { ok: false, code: "failed", message: invalid }
  const readiness = await checkForgeReadiness(input.repoRoot, input.forge, run)
  if (readiness.status !== "ready") {
    return {
      ok: false,
      code: readiness.status,
      message: readiness.remediation ?? `${readiness.binary} is not ready.`,
    }
  }

  const headRes = await ctx.git.run(input.repoRoot, ["rev-parse", "HEAD"], { fresh: true })
  const currentHead = headRes.stdout.trim()
  if (headRes.code !== 0 || currentHead !== input.approvedHeadSha) {
    return {
      ok: false,
      code: "head-mismatch",
      message: `Current HEAD (${currentHead.slice(0, 7) || "unknown"}) no longer matches approved HEAD (${input.approvedHeadSha.slice(0, 7)}). Re-approve before creating a pull request.`,
    }
  }

  const assignedReviewers = filterReviewersExcludingAuthor(
    (input.reviewers ?? []).filter((name) => !name.trim().startsWith("-")),
    input.authorLogin ?? readiness.account,
  )

  const argv: string[] =
    input.forge === "bitbucket"
      ? [
          "bkt",
          "pr",
          "create",
          "--title",
          input.title,
          "--description",
          stripShip(input.body),
          "--source",
          input.headBranch,
          "--target",
          input.baseBranch,
          ...(input.draft ? ["--draft"] : []),
          ...assignedReviewers.flatMap((rev) => ["--reviewer", rev]),
        ]
      : [
          "gh",
          "pr",
          "create",
          "--title",
          input.title,
          "--body",
          stripShip(input.body),
          "--base",
          input.baseBranch,
          "--head",
          input.headBranch,
          ...(input.draft ? ["--draft"] : []),
          ...assignedReviewers.flatMap((rev) => ["--reviewer", rev]),
        ]

  const res = await run(input.repoRoot, argv)
  if (res?.code !== 0) {
    return {
      ok: false,
      code: "failed",
      message: res?.stderr.trim() || res?.stdout.trim() || `Failed to create ${input.forge} PR.`,
    }
  }
  const urlMatch = res.stdout.match(/https:\/\/\S+/)
  const url = urlMatch?.[0] ?? res.stdout.trim()
  const numMatch = url.match(/\/(?:pull|pull-requests)\/(\d+)/)
  return {
    ok: true,
    url,
    number: numMatch?.[1] ? Number(numMatch[1]) : null,
    forge: input.forge,
    assignedReviewers,
  }
}
