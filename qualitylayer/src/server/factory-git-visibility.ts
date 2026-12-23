// How Git sees a factory's files, and the `.gitignore` lines that let a team share them.

import {
  readGitignore,
  SUGGESTED_GITIGNORE_PATCH,
  sharedGitignore,
} from "../core/factory/discovery.ts"
import type { Ctx } from "../ctx.ts"
import {
  COMPONENTS_REPO_DIR,
  FACTORIES_REPO_DIR,
  type FactoryGitVisibility,
  type GitFileShareState,
  PAGES_REPO_DIR,
} from "../factory-contracts.ts"

async function inspectFileVisibility(
  ctx: Ctx,
  checkoutRoot: string,
  rel: string,
  trackedSet: ReadonlySet<string>,
  statusMap: ReadonlyMap<string, string>,
): Promise<{
  relPath: string
  state: GitFileShareState
  ignoreSource?: string
  ignoreLine?: number
  ignorePattern?: string
}> {
  const normalized = rel.replaceAll("\\", "/")
  const ignoreCheck = await ctx.git.run(
    checkoutRoot,
    ["check-ignore", "-v", "-n", "--no-index", "--", normalized],
    { fresh: true },
  )
  const ignoreOut = ignoreCheck.stdout.trim()
  let ignored = false
  let ignoreSource: string | undefined
  let ignoreLine: number | undefined
  let ignorePattern: string | undefined
  if (ignoreCheck.code === 0 && ignoreOut && !ignoreOut.startsWith("::\t")) {
    const [meta] = ignoreOut.split("\t")
    const match = /^(.*):(\d+):(.*)$/.exec(meta ?? "")
    if (match) {
      ignoreSource = match[1]
      ignoreLine = Number(match[2])
      ignorePattern = match[3]
      ignored = !(ignorePattern?.startsWith("!") ?? false)
    } else {
      ignored = true
    }
  }
  const state = classifyGitFileState(normalized, ignored, trackedSet, statusMap)
  return {
    relPath: normalized,
    state,
    ...(ignoreSource ? { ignoreSource } : {}),
    ...(ignoreLine !== undefined ? { ignoreLine } : {}),
    ...(ignorePattern ? { ignorePattern } : {}),
  }
}

function classifyGitFileState(
  normalized: string,
  ignored: boolean,
  trackedSet: ReadonlySet<string>,
  statusMap: ReadonlyMap<string, string>,
): GitFileShareState {
  if (ignored && !trackedSet.has(normalized)) return "ignored"
  if (!trackedSet.has(normalized)) return "untracked"
  const xy = statusMap.get(normalized)
  if (!xy) return "committed"
  return xy[0] !== " " && xy[0] !== "?" && xy[1] === " " ? "staged" : "tracked-dirty"
}

async function trackedFiles(ctx: Ctx, checkoutRoot: string): Promise<Set<string>> {
  const listed = await ctx.git.run(checkoutRoot, ["ls-files", "-z"], { fresh: true })
  return new Set(listed.code === 0 ? listed.stdout.split("\0").filter(Boolean) : [])
}

/** Each changed path's two-letter `git status --porcelain` state. */
async function changedFiles(ctx: Ctx, checkoutRoot: string): Promise<Map<string, string>> {
  const states = new Map<string, string>()
  const status = await ctx.git.run(checkoutRoot, ["status", "--porcelain", "-z"], { fresh: true })
  if (status.code !== 0) return states
  for (const entry of status.stdout.split("\0"))
    if (entry.length >= 4) states.set(entry.slice(3), entry.slice(0, 2))
  return states
}

/** Check Git visibility (ignored / untracked / staged / dirty / committed) for a file list. */
export async function computeGitVisibility(
  ctx: Ctx,
  checkoutRoot: string,
  relPaths: readonly string[],
): Promise<FactoryGitVisibility> {
  const top = await ctx.git.topLevel(checkoutRoot)
  if (!top) {
    return {
      overall: "not-a-repo",
      files: relPaths.map((relPath) => ({ relPath, state: "not-a-repo" })),
      runtimeFilesStillIgnored: true,
    }
  }

  const trackedSet = await trackedFiles(ctx, checkoutRoot)
  const statusMap = await changedFiles(ctx, checkoutRoot)

  const files = await Promise.all(
    relPaths.map((rel) => inspectFileVisibility(ctx, checkoutRoot, rel, trackedSet, statusMap)),
  )
  const anyIgnored = files.some((f) => f.state === "ignored")
  const anyUncommitted = files.some(
    (f) => f.state === "untracked" || f.state === "staged" || f.state === "tracked-dirty",
  )

  const runtimeCheck = await ctx.git.run(
    checkoutRoot,
    ["check-ignore", "--no-index", "--", ".qualitylayer/tasks/probe.json"],
    { fresh: true },
  )
  const runtimeFilesStillIgnored = runtimeCheck.code === 0
  const overall: FactoryGitVisibility["overall"] = anyIgnored
    ? "ignored"
    : anyUncommitted
      ? "uncommitted"
      : "committed"

  return {
    overall,
    files,
    runtimeFilesStillIgnored,
    ...(anyIgnored || !runtimeFilesStillIgnored
      ? { suggestedGitignorePatch: SUGGESTED_GITIGNORE_PATCH }
      : {}),
  }
}

/**
 * Safely apply the `.gitignore` sharing patch while preserving every unrelated line (such as
 * `.warp-ui-screenshots/`!) and checking `expectedGitignoreDigest` for 409 conflicts.
 */
export async function applyFactoryGitignorePatch(
  ctx: Ctx,
  checkoutRoot: string,
  expectedGitignoreDigest: string | null,
): Promise<
  | { ok: true; gitVisibility: FactoryGitVisibility }
  | { ok: false; conflict: true; diskDigest: string | null }
> {
  const { path, content, digest } = await readGitignore(ctx, checkoutRoot)
  if (expectedGitignoreDigest !== digest) return { ok: false, conflict: true, diskDigest: digest }
  await ctx.fs.atomicWrite(path, sharedGitignore(content))

  const visibility = await computeGitVisibility(ctx, checkoutRoot, [
    `${FACTORIES_REPO_DIR}/.keep`,
    `${COMPONENTS_REPO_DIR}/.keep`,
    `${PAGES_REPO_DIR}/.keep`,
  ])
  return { ok: true, gitVisibility: visibility }
}
