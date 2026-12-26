// What Git makes of a factory's files: shared, waiting for a commit, or ignored.
import type { Ctx } from "../../ctx.ts"
import type { FactoryGitVisibility, GitFileShareState } from "../../factory-contracts.ts"
import { byCode } from "../code-order.ts"
import { readGitignore, SUGGESTED_GITIGNORE_PATCH } from "./gitignore-share.ts"

type FileVisibility = FactoryGitVisibility["files"][number]
type OverallVisibility = FactoryGitVisibility["overall"]

type IgnoreRule = { source: string; line: number; pattern: string }

function parseCheckIgnoreVerbose(stdout: string): Map<string, IgnoreRule> {
  const map = new Map<string, IgnoreRule>()
  // Format with -v (and core.quotePath=false): <source>:<linenum>:<pattern>\t<pathname>
  // Note: with -v, Git also reports matching `!` negation rules; a pattern starting with `!`
  // means the path is explicitly UN-IGNORED (visible to Git), so we skip it.
  for (const line of stdout.split(/\r?\n/)) {
    const tab = line.indexOf("\t")
    if (tab === -1) continue
    const left = line.slice(0, tab)
    const pathname = line.slice(tab + 1).trim()
    const match = /^([^:]+):(\d+):(.*)$/.exec(left)
    if (match?.[1] && pathname) {
      const pattern = match[3] ?? ""
      if (pattern.startsWith("!")) continue
      map.set(pathname, {
        source: match[1],
        line: Number(match[2]) || 0,
        pattern,
      })
    }
  }
  return map
}

function parsePorcelainStatus(stdout: string): Map<string, string> {
  const map = new Map<string, string>()
  const entries = stdout.includes("\0") ? stdout.split("\0") : stdout.split(/\r?\n/)
  for (const entry of entries) {
    if (entry.length < 4) continue
    const xy = entry.slice(0, 2)
    const path = entry.slice(3).trim()
    if (path) map.set(path, xy)
  }
  return map
}

/** A runtime file no repository holds: the .gitignore is right as long as Git ignores it. */
const RUNTIME_PROBE = ".qualitylayer/runtime-probe.json"

/** Asks Git which closure files, and whether the runtime probe, are ignored. */
async function readIgnoreRules(
  ctx: Ctx,
  checkoutRoot: string,
  paths: readonly string[],
): Promise<Map<string, IgnoreRule>> {
  const res = await ctx.git.run(checkoutRoot, [
    "-c",
    "core.quotePath=false",
    "check-ignore",
    "-v",
    "--no-index",
    "--",
    ...paths,
    RUNTIME_PROBE,
  ])
  return res.code === 0 || res.code === 1 ? parseCheckIgnoreVerbose(res.stdout) : new Map()
}

async function readTrackedPaths(
  ctx: Ctx,
  checkoutRoot: string,
  paths: readonly string[],
): Promise<Set<string>> {
  const res = await ctx.git.run(checkoutRoot, ["ls-files", "-z", "--", ...paths])
  if (res.code !== 0) return new Set()
  return new Set(
    res.stdout
      .split("\0")
      .map((s) => s.trim())
      .filter(Boolean),
  )
}

async function readStatusCodes(
  ctx: Ctx,
  checkoutRoot: string,
  paths: readonly string[],
): Promise<Map<string, string>> {
  const res = await ctx.git.run(checkoutRoot, [
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
    "--",
    ...paths,
  ])
  return res.code === 0 ? parsePorcelainStatus(res.stdout) : new Map()
}

/** The share state of one file that is not ignored, from its two-letter `git status` code. */
function shareStateOf(tracked: boolean, xy: string | undefined): GitFileShareState {
  if (!tracked) return xy === "A " || xy === "AM" ? "staged" : "untracked"
  if (!xy) return "committed"
  const stagedOnly = xy[0] !== " " && xy[0] !== "?" && xy[1] === " "
  return stagedOnly ? "staged" : "tracked-dirty"
}

const AWAITING_COMMIT: readonly GitFileShareState[] = ["untracked", "staged", "tracked-dirty"]

/** What holds the files back from being shared, or null when all of them are committed. */
function unsharedState(
  files: ReadonlyArray<{ state: GitFileShareState }>,
): "ignored" | "uncommitted" | null {
  if (files.some((f) => f.state === "ignored")) return "ignored"
  return files.some((f) => AWAITING_COMMIT.includes(f.state)) ? "uncommitted" : null
}

async function committedOrPushed(ctx: Ctx, checkoutRoot: string): Promise<OverallVisibility> {
  const ahead = await ctx.git.run(checkoutRoot, ["rev-list", "--count", "@{u}..HEAD"])
  return ahead.code === 0 && ahead.stdout.trim() === "0" ? "pushed" : "committed"
}

/**
 * Computes full-closure Git visibility for a set of repo-relative paths (covering both factory
 * files and any referenced `.qualitylayer/components/**` files) by asking Git directly.
 */
export async function computeGitVisibility(
  ctx: Ctx,
  checkoutRoot: string,
  relPaths: readonly string[],
): Promise<FactoryGitVisibility> {
  const top = await ctx.git.topLevel(checkoutRoot)
  if (top === null) {
    return {
      overall: "not-a-repo",
      files: relPaths.map((relPath) => ({ relPath, state: "not-a-repo" })),
      runtimeFilesStillIgnored: true,
    }
  }

  const uniquePaths = [...new Set(relPaths)].sort(byCode)
  if (uniquePaths.length === 0) {
    return {
      overall: "committed",
      files: [],
      runtimeFilesStillIgnored: true,
    }
  }

  const ignoreRules = await readIgnoreRules(ctx, checkoutRoot, uniquePaths)
  const trackedPaths = await readTrackedPaths(ctx, checkoutRoot, uniquePaths)
  const statusCodes = await readStatusCodes(ctx, checkoutRoot, uniquePaths)

  const files = uniquePaths.map((relPath): FileVisibility => {
    const ignored = ignoreRules.get(relPath)
    const tracked = trackedPaths.has(relPath)
    if (!ignored || tracked) {
      return { relPath, state: shareStateOf(tracked, statusCodes.get(relPath)) }
    }
    return {
      relPath,
      state: "ignored",
      ignoreSource: ignored.source,
      ignoreLine: ignored.line,
      ignorePattern: ignored.pattern,
    }
  })
  const overall = unsharedState(files) ?? (await committedOrPushed(ctx, checkoutRoot))

  return {
    overall,
    files,
    runtimeFilesStillIgnored: ignoreRules.has(RUNTIME_PROBE),
    ...(overall === "ignored"
      ? {
          suggestedGitignorePatch: SUGGESTED_GITIGNORE_PATCH,
          gitignoreDigest: (await readGitignore(ctx, checkoutRoot)).digest,
        }
      : {}),
  }
}

/** The share state of some of the files a repository-wide pass looked at. */
export function summarizeFileStates(
  files: ReadonlyArray<{ state: GitFileShareState }>,
  repoOverall: OverallVisibility,
): OverallVisibility {
  if (files.length === 0) return repoOverall
  return unsharedState(files) ?? (repoOverall === "pushed" ? "pushed" : "committed")
}
