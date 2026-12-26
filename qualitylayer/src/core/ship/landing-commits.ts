// Commits as the App lists them: named ones, and those made after an approval. From git alone.

import type { Ctx } from "../../ctx.ts"
import { isAncestor } from "./landing-git.ts"

export type LandingCommit = {
  sha: string
  subject: string
  files: number
  added: number
  removed: number
}

/** How many commits after an approval are listed. */
export const SINCE_LIMIT = 50

function parseLog(text: string): LandingCommit[] {
  return text
    .split("\x1e")
    .slice(1)
    .map((entry) => {
      const [header = "", ...lines] = entry.split("\n")
      const [sha = "", subject = ""] = header.split("\x1f")
      const commit: LandingCommit = { sha, subject, files: 0, added: 0, removed: 0 }
      for (const line of lines) {
        const [added, removed] = line.split("\t")
        if (added === undefined || removed === undefined) continue
        commit.files += 1
        commit.added += Number(added) || 0
        commit.removed += Number(removed) || 0
      }
      return commit
    })
}

/** Named commits with their subjects and line totals, in the order given; unknown ones are left out. */
export async function describeCommits(
  ctx: Ctx,
  cwd: string,
  shas: string[],
): Promise<LandingCommit[]> {
  const commits: LandingCommit[] = []
  for (const sha of shas.slice(0, SINCE_LIMIT)) {
    const log = await ctx.git.run(cwd, ["log", "-1", "--format=%x1e%H%x1f%s", "--numstat", sha])
    if (log.code === 0) commits.push(...parseLog(log.stdout))
  }
  return commits
}

/** The commits after the approved head, newest first, at most 50. A rewritten branch has none. */
export async function commitsSince(
  ctx: Ctx,
  cwd: string,
  approvedHead: string,
  tip: string | null,
): Promise<LandingCommit[]> {
  if (tip === null || tip === approvedHead || !(await isAncestor(ctx, cwd, approvedHead, tip)))
    return []
  const log = await ctx.git.run(cwd, [
    "log",
    "--first-parent",
    `--max-count=${SINCE_LIMIT}`,
    "--format=%x1e%H%x1f%s",
    "--numstat",
    `${approvedHead}..${tip}`,
  ])
  return log.code === 0 ? parseLog(log.stdout) : []
}
