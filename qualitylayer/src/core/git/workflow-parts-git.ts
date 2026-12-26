import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { GIT_AT_ONCE, mapBounded } from "./bounded.ts"
import { taskDiffArgs } from "./task-diff.ts"
import { verifyPaths } from "./verify-paths.ts"
import { type VerifyRange, verifyDiffArgs, verifyRange } from "./verify-range.ts"
import { buildOwnedPart, type OwnedPart, type PartSource } from "./workflow-parts.ts"

export type RawFile = {
  path: string
  from?: string
  status: string
  before: PartSource | null
  after: PartSource | null
}

const PATCH_LIMIT = "The workflow patch exceeds the reading limit"
const PATCH_INVENTORY = "The workflow patch inventory changed"
const PATCH_UNREADABLE = "The workflow's registered patches could not be read"

/**
 * The most pathspec bytes one run names: well inside Windows' 32,767-character command line once
 * git's own arguments and quoting are added, and as safe on POSIX.
 */
const RUN_PATH_BYTES = 20 * 1024

const showArgs = (commit: string, paths?: string[]) => [
  "show",
  "-M",
  "--src-prefix=a/",
  "--dst-prefix=b/",
  ...taskDiffArgs([commit], paths).slice(1),
  ":(exclude)docs/plans/**",
]

function sideSource(hash: string, mode: string, path: string): PartSource | null {
  return /^0+$/.test(hash) ? null : { kind: "git", hash, mode, path }
}

function rawFiles(raw: string): RawFile[] {
  const fields = raw.split("\0")
  const files: RawFile[] = []
  for (let i = 0; i < fields.length; i++) {
    const meta = fields[i] ?? ""
    if (!meta.startsWith(":")) continue
    const [oldMode = "", newMode = "", oldHash = "", newHash = "", status = ""] = meta
      .slice(1)
      .split(" ")
    const oldPath = fields[++i] ?? ""
    const path = /^[RC]/.test(status) ? (fields[++i] ?? "") : oldPath
    if (!path || path.startsWith("docs/plans/")) {
      files.push({ path, status, before: null, after: null })
      continue
    }
    files.push({
      path,
      ...(oldPath !== path ? { from: oldPath } : {}),
      status: status[0] ?? "M",
      before: sideSource(oldHash, oldMode, oldPath),
      after: sideSource(newHash, newMode, path),
    })
  }
  return files
}

function splitPatch(text: string) {
  const starts = [...text.matchAll(/^diff --git /gm)].map((match) => match.index)
  return {
    header: text.slice(0, starts[0]),
    patches: starts.map((start, index) => text.slice(start, starts[index + 1] ?? text.length)),
  }
}

const runPaths = (file: RawFile): string[] => (file.from ? [file.path, file.from] : [file.path])

const pathBytes = (file: RawFile): number =>
  runPaths(file).reduce((sum, path) => sum + Buffer.byteLength(`:(literal)${path}`) + 1, 0)

function splitByPathBytes(chunk: readonly RawFile[]): RawFile[][] {
  const runs: RawFile[][] = []
  let run: RawFile[] = []
  let cost = 0
  for (const file of chunk) {
    const add = pathBytes(file)
    if (run.length > 0 && cost + add > RUN_PATH_BYTES) {
      runs.push(run)
      run = []
      cost = 0
    }
    run.push(file)
    cost += add
  }
  if (run.length > 0) runs.push(run)
  return runs
}

function batches(files: readonly RawFile[], count: number): RawFile[][] {
  const size = Math.ceil(files.length / Math.min(count, files.length))
  const runs: RawFile[][] = []
  for (let at = 0; at < files.length; at += size)
    runs.push(...splitByPathBytes(files.slice(at, at + size)))
  return runs
}

async function filePatches(
  ctx: Ctx,
  task: Task,
  commit: string,
  files: readonly RawFile[],
  limit: number,
): Promise<{ texts: string[]; bytes: number }> {
  let bytes = 0
  let header = false
  const runs = await mapBounded(batches(files, GIT_AT_ONCE), async (run) => {
    const read = await ctx.git.run(task.repoRoot, showArgs(commit, run.flatMap(runPaths)), {
      maxOutputBytes: limit,
    })
    if (read.code !== 0) throw new Error(PATCH_UNREADABLE)
    const parsed = splitPatch(read.stdout)
    if (parsed.patches.length !== run.length) throw new Error(PATCH_INVENTORY)
    for (const text of parsed.patches) bytes += Buffer.byteLength(text)
    if (!header) {
      header = true
      bytes += Buffer.byteLength(parsed.header)
    }
    if (bytes >= limit) throw new Error(PATCH_LIMIT)
    return parsed.patches
  })
  return { texts: runs.flat(), bytes }
}

function rawInventoryArgs(commit: string, base?: string, paths?: string[]) {
  const targets = paths?.map((path) => `:(literal)${path}`)
  if (base)
    return [
      "diff",
      "--raw",
      "--abbrev=64",
      "--no-renames",
      "-z",
      base,
      commit,
      "--",
      ...(targets ?? verifyPaths),
    ]
  return [
    "diff-tree",
    "--root",
    "--first-parent",
    "--diff-merges=first-parent",
    "--no-commit-id",
    "--raw",
    "--abbrev=64",
    "-M",
    "-r",
    "-z",
    commit,
    ...(targets ? ["--", ...targets] : []),
  ]
}

async function loadCommitPatches(
  ctx: Ctx,
  task: Task,
  commit: string,
  visible: RawFile[],
  options: { metadata: boolean; limit: number; paths?: string[]; base?: string },
): Promise<{ patches: string[]; bytes: number }> {
  if (options.metadata) return { patches: [], bytes: 0 }
  if (!options.base && options.paths === undefined && visible.length > 1) {
    const read = await filePatches(ctx, task, commit, visible, options.limit)
    return { patches: read.texts, bytes: read.bytes }
  }
  const args = options.base
    ? verifyDiffArgs({ base: options.base, head: commit }, options.paths)
    : showArgs(commit, options.paths)
  const patch = await ctx.git.run(task.repoRoot, args, { maxOutputBytes: options.limit })
  if (patch.code !== 0) throw new Error(PATCH_UNREADABLE)
  const bytes = Buffer.byteLength(patch.stdout)
  if (bytes >= options.limit) throw new Error(PATCH_LIMIT)
  return { patches: splitPatch(patch.stdout).patches, bytes }
}

export async function commitParts(
  ctx: Ctx,
  task: Task,
  commit: string,
  options: { metadata: boolean; limit: number; paths?: string[]; base?: string },
): Promise<{ parts: OwnedPart[]; bytes: number }> {
  const raw = await ctx.git.run(
    task.repoRoot,
    rawInventoryArgs(commit, options.base, options.paths),
    // About 150 bytes a file: a commit that opens a whole repository lists thousands of them.
    { maxOutputBytes: 16 * 1024 * 1024 },
  )
  if (raw.code !== 0) throw new Error(PATCH_UNREADABLE)
  const visible = rawFiles(raw.stdout).filter(
    (file) => file.path && !file.path.startsWith("docs/plans/"),
  )
  const { patches, bytes } = await loadCommitPatches(ctx, task, commit, visible, options)
  if (!options.metadata && patches.length !== visible.length) throw new Error(PATCH_INVENTORY)
  const parts = visible.map((file, index) =>
    buildOwnedPart(task, commit, file, patches[index] ?? "", options),
  )
  const size = options.metadata
    ? Buffer.byteLength(JSON.stringify(parts.map((part) => part.view)))
    : bytes
  if (size > options.limit) throw new Error("The workflow inventory exceeds the reading limit")
  return { parts, bytes: size }
}

/** Resolve the branch commit range (`base..HEAD`) for a non-chat task with plain git commits. */
export async function resolveBranchRange(ctx: Ctx, task: Task): Promise<VerifyRange | null> {
  if (task.type === "chat") return null
  const headRun = await ctx.git.run(task.repoRoot, ["rev-parse", "--verify", "HEAD^{commit}"])
  if (headRun.code !== 0) return null
  const range = await verifyRange(ctx, task, headRun.stdout.trim())
  return range !== null && range.commits.length > 0 ? range : null
}
