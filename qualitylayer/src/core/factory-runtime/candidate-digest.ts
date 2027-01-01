// Deterministic CandidateProofDigest computation covering base SHA, HEAD SHA, index, working tree,
// untracked files, and tool configuration files so checks & approvals bind strictly to one tree.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { CandidateProofDigest } from "../../factory-contracts.ts"
import { fileRevision, submodulesIn } from "../git/entry-revision.ts"
import { foreignFiles } from "../git/task-change.ts"
import { verifyPaths } from "../git/verify-paths.ts"
import type { Task } from "../task/store.ts"

const TOOL_CONFIG_FILES = [
  "package.json",
  "biome.json",
  "tsconfig.json",
  ".qlty/qlty.toml",
  ".qualitylayer/factories",
  ".qualitylayer/components",
]

function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex")
}

/** What Git prints. A query that fails is never an empty answer: that would read as a clean tree. */
async function gitText(ctx: Ctx, cwd: string, args: string[]): Promise<string> {
  const { code, stdout, stderr } = await ctx.git.run(cwd, args, { fresh: true })
  if (code === 0) return stdout
  const said = stderr.trim().split("\n")[0] || `git ${args[0]} exited with ${code}`
  throw new Error(`Git could not read the code, so no check result counts for it: ${said}`)
}

/** The commit the checkout is on, or its files; a repository without one answers 1 and says nothing. */
async function headOf(ctx: Ctx, cwd: string, at: "HEAD" | "HEAD^{tree}"): Promise<string> {
  const head = ["rev-parse", "--verify", "--quiet", at]
  const { code } = await ctx.git.run(cwd, head, { fresh: true })
  return code === 1 ? "unborn" : (await gitText(ctx, cwd, head)).trim()
}

// The person's own diff program and text filters neither shape what is hashed nor stop it.
const DIFF = ["--binary", "--no-color", "--no-ext-diff", "--no-textconv", "--"]

/** What the checkout of each changed submodule holds: the diff says only that it changed. */
async function submodulesOf(
  ctx: Ctx,
  cwd: string,
  { diff, paths }: { diff: string; paths: readonly string[] },
): Promise<string> {
  if (!/^\+Subproject commit /m.test(diff)) return ""
  const args = ["diff", "--raw", "-z", "--no-renames", "--", ...paths]
  const held: [string, string][] = []
  for (const path of submodulesIn(await gitText(ctx, cwd, args)))
    held.push([path, await fileRevision(ctx, join(cwd, path))])
  return JSON.stringify(held)
}

/** An untracked entry with whether it may run; one that is gone or cannot be read says so. */
async function untrackedRevision(ctx: Ctx, path: string): Promise<string> {
  const runs = ((await ctx.fs.lstat?.(path))?.mode ?? 0) & 0o100 ? "runs" : ""
  return sha256(`${runs}\0${await fileRevision(ctx, path)}`)
}

/** The code as it stands: its digest, and each untracked file's own by path. */
export type CandidateState = {
  digest: CandidateProofDigest
  untracked: ReadonlyMap<string, string>
}

/**
 * Compute a deterministic content digest of the current repository candidate tree.
 * The code only: a task's own Plan and records change while it is checked, and are no part of it.
 * Any staged, unstaged, untracked, committed or tool-config change alters `combinedDigest`; a commit
 * written again with the same files does not, so what was checked and reviewed stands. Throws where
 * Git cannot read the code: a result of such a tree would stand for another one.
 */
export async function computeCandidateProofDigest(
  ctx: Ctx,
  repoRoot: string,
): Promise<CandidateProofDigest> {
  return (await candidateState(ctx, repoRoot)).digest
}

/**
 * The code of a task as its factory's checks and reviews see it. Another session's unfinished file in the
 * same checkout is no part of it: saving that one takes back nothing that was checked or read here.
 */
export const taskCandidate = async (ctx: Ctx, task: Task): Promise<CandidateState> =>
  candidateState(ctx, task.repoRoot, await foreignFiles(ctx, task))

export async function candidateState(
  ctx: Ctx,
  repoRoot: string,
  others: readonly string[] = [],
): Promise<CandidateState> {
  const paths = [...verifyPaths, ...others.map((path) => `:(exclude,literal)${path}`)]
  const [headSha, headTree, indexDiff, workingDiff, untrackedList] = await Promise.all([
    headOf(ctx, repoRoot, "HEAD"),
    headOf(ctx, repoRoot, "HEAD^{tree}"),
    gitText(ctx, repoRoot, ["diff", "--cached", ...DIFF, ...paths]),
    gitText(ctx, repoRoot, ["diff", ...DIFF, ...paths]),
    gitText(ctx, repoRoot, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...paths]),
  ])

  const baseSha = headSha
  const indexDigest = sha256(indexDiff)
  const submodules = await submodulesOf(ctx, repoRoot, { diff: workingDiff, paths })
  const workingTreeDigest = sha256(workingDiff + submodules)

  // Hash untracked file names + contents deterministically.
  const untrackedNames = untrackedList
    .split("\0")
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b))
  const untrackedHasher = createHash("sha256")
  const untracked = new Map<string, string>()
  for (const rel of untrackedNames) {
    const held = await untrackedRevision(ctx, join(repoRoot, rel)).catch(() => "<unreadable>")
    untracked.set(rel, held)
    untrackedHasher.update(`file:${rel}\0${held}\0`)
  }
  const untrackedDigest = untrackedHasher.digest("hex")

  // Hash key tool configuration snapshots so a tool config edit invalidates prior green checks.
  const configHasher = createHash("sha256")
  for (const rel of TOOL_CONFIG_FILES) {
    const abs = join(repoRoot, rel)
    if (await ctx.fs.exists(abs)) {
      try {
        const text = await ctx.fs.readFile(abs)
        configHasher.update(`${rel}:${sha256(text)}\n`)
      } catch {
        // Directory or non-file config root: record git ls-files digest under it.
        const tree = await gitText(ctx, repoRoot, ["ls-files", "--stage", "--", rel])
        configHasher.update(`${rel}:${sha256(tree)}\n`)
      }
    }
  }
  const toolConfigDigest = configHasher.digest("hex")

  const combinedDigest = sha256(
    [
      `head:${headTree}`,
      `index:${indexDigest}`,
      `work:${workingTreeDigest}`,
      `untracked:${untrackedDigest}`,
      `config:${toolConfigDigest}`,
    ].join("\n"),
  )

  return {
    digest: {
      baseSha,
      headSha,
      indexDigest,
      workingTreeDigest,
      untrackedDigest,
      toolConfigDigest,
      combinedDigest,
    },
    untracked,
  }
}
