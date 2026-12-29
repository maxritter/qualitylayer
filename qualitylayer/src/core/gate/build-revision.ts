import { createHash } from "node:crypto"
import { join } from "node:path"
import { type Ctx, memoryFailure } from "../../ctx.ts"
import { buildBase } from "../git/base.ts"
import { submodulesIn } from "../git/entry-revision.ts"
import { secondChanges } from "../git/implement-repository.ts"
import { untrackedFiles } from "../git/repo.ts"
import { revisionPaths } from "../git/revision-paths.ts"
import { hasReviewCandidate, selectedReviewCandidate } from "../review-candidate.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import {
  digest,
  fileRevision,
  plannedPaths,
  savedRevision,
  savedRevisionPath,
  within,
} from "./build-paths.ts"

type RevisionScope = {
  base: string
  planned: string[] | null
  external: [string, string][]
}

/** The last revision of each task, with what it was read from. */
const revisions = new WeakMap<Ctx["git"], Map<string, { seen: string; revision: string }>>()

/**
 * Everything a build's revision is read from, cheaply: the base, HEAD, staged/unstaged working
 * tree diff, and untracked files (excluding docs/plans/**). Works identically in Implement,
 * Verify, and Review with zero auto-commit or commit-registration policing.
 */
async function revisionInputs(
  ctx: Ctx,
  task: Task,
  scope: RevisionScope,
): Promise<{ seen: string; submodules: [string, string][] } | null> {
  const { base, planned, external } = scope
  const head = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])
  const raw =
    planned?.length === 0
      ? { code: 0, stdout: "" }
      : await ctx.git.run(task.repoRoot, [
          "diff",
          "--raw",
          "-z",
          "--abbrev=40",
          "HEAD",
          "--",
          ...(planned === null ? ["."] : planned.map((p) => `:(literal)${p}`)),
          ":(exclude)docs/plans/**",
        ])
  const fresh = await untrackedFiles(ctx, task.repoRoot)
  if (head.code !== 0 || raw.code !== 0 || fresh === null) return null
  const changed = raw.stdout.split("\0").filter((field) => field !== "" && !field.startsWith(":"))
  const added = fresh.filter(
    (p) => !p.startsWith("docs/plans/") && (planned === null || within(planned, p)),
  )
  const contents: [string, string][] = []
  for (const path of [...new Set([...changed, ...added])])
    contents.push([path, await fileRevision(ctx, join(task.repoRoot, path))])
  const modules = new Set(submodulesIn(raw.stdout))
  const seen = digest(
    JSON.stringify({
      base,
      head: head.stdout,
      raw: raw.stdout,
      planned,
      contents,
      ...(external.length === 0 ? {} : { external }),
    }),
  )
  return { seen, submodules: contents.filter(([path]) => modules.has(path)) }
}

function revisionReadError(task: Task, committed: number, working: number): Error {
  const [operation, code] =
    committed !== 0
      ? ["git diff --binary <recorded-base> HEAD", committed]
      : working !== 0
        ? ["git diff --binary HEAD", working]
        : ["untracked file inventory (git ls-files --others --exclude-standard -z)", null]
  return new Error(
    `Cannot inspect the complete build diff in repository ${JSON.stringify(task.repoRoot.slice(0, 300))}: ${operation} failed${code === null ? "" : ` (exit ${code})`}. No build revision was recorded. Fix the Git failure in that checkout, then rerun qualitylayer next.`,
  )
}

/**
 * The revision itself: git diff <base>...HEAD plus staged/unstaged working tree edits plus
 * untracked files (excluding docs/plans/**). Never requires commits or commit registration. Of a
 * changed submodule the diff says only that it is, so what its checkout holds is given.
 */
async function readRevision(
  ctx: Ctx,
  task: Task,
  scope: RevisionScope,
  submodules: [string, string][],
): Promise<string> {
  const { base, planned, external } = scope
  const revision = revisionDigest(base)
  const append = async (target: string, paths: string[]) => {
    const result = await ctx.git.run(
      task.repoRoot,
      ["diff", "--binary", target, "--", ...paths, ":(exclude)docs/plans/**"],
      { onStdout: revision.write },
    )
    if (result.code !== 0 && memoryFailure(result.stderr)) throw new Error("Out of memory")
    // Buffered Git adapters return the text directly.
    if (result.stdout) revision.write(result.stdout)
    return result.code
  }
  const committed = await append(`${base}...HEAD`, ["."])
  if (committed !== 0) throw revisionReadError(task, committed, 0)
  revision.write("\0")
  const working =
    planned?.length === 0
      ? 0
      : await append("HEAD", planned === null ? ["."] : planned.map((p) => `:(literal)${p}`))
  if (working !== 0) throw revisionReadError(task, 0, working)
  const fresh = await untrackedFiles(ctx, task.repoRoot)
  if (fresh === null) throw revisionReadError(task, 0, 0)
  const files = [...submodules]
  for (const path of fresh.filter(
    (p) => !p.startsWith("docs/plans/") && (planned === null || within(planned, p)),
  )) {
    files.push([path, await fileRevision(ctx, join(task.repoRoot, path))])
  }
  return revision.finish(files, external)
}

/** JSON-escaped in pieces this size, so a huge diff never becomes one doubled string. */
const ESCAPE_SLICE = 4 * 1024 * 1024

/**
 * The SHA-256 of `JSON.stringify({ base, diff, files, external? })`, fed to the hash in slices.
 * A diff that turns thousands of files from ciphertext to plaintext runs to hundreds of MB, and
 * stringifying it whole ran out of memory (21 December 2026); the digest stays byte-identical.
 */
export function revisionDigest(base: string) {
  const hash = createHash("sha256")
  hash.update(`{"base":${JSON.stringify(base)},"diff":"`)
  function write(diff: string) {
    for (let at = 0; at < diff.length; ) {
      let end = Math.min(at + ESCAPE_SLICE, diff.length)
      // Never split a surrogate pair: JSON.stringify escapes a lone half, but not a whole pair.
      const last = diff.charCodeAt(end - 1)
      if (end < diff.length && last >= 0xd800 && last <= 0xdbff) end++
      hash.update(JSON.stringify(diff.slice(at, end)).slice(1, -1))
      at = end
    }
  }
  function finish(files: [string, string][], external: [string, string][]) {
    hash.update(`","files":${JSON.stringify(files)}`)
    if (external.length > 0) hash.update(`,"external":${JSON.stringify(external)}`)
    hash.update("}")
    return hash.digest("hex")
  }
  return { write, finish }
}

async function reviewCandidateRevision(ctx: Ctx, task: Task): Promise<string> {
  const selected = await selectedReviewCandidate(ctx, task).catch(() => null)
  return digest(
    JSON.stringify(
      selected
        ? {
            candidate: selected.id,
            repository: selected.repo,
            checkout: selected.choice.checkout,
            head: selected.choice.head,
            plan: selected.plan,
          }
        : { staleReviewCandidate: task.repoId, task: task.slug },
    ),
  )
}

async function resolveScope(ctx: Ctx, task: Task): Promise<RevisionScope> {
  const fm = await readmeFrontmatter(ctx, task)
  if (typeof fm.base !== "string" || fm.base === "")
    throw new Error("No recorded build base; establish the task branch before verification")
  // Measured from where the build meets its main line now: a rebase onto a newer main, or a merge
  // of it, does not bring other people's commits into the build's revision.
  const base = await buildBase(ctx, task)
  if (base === null)
    throw new Error("The recorded build base is unavailable; restore it before verification")
  const named = await plannedPaths(ctx, task)
  const paths = named === null ? null : revisionPaths(task.repoRoot, named)
  const external: [string, string][] = []
  for (const path of [
    ...(paths?.external ?? []),
    ...(await secondChanges(ctx, task)).map(({ root }) => root),
  ])
    external.push([path, await fileRevision(ctx, path)])
  return { base, planned: paths?.local ?? null, external }
}

/**
 * Includes every committed change since the base, and the staged, unstaged and new code of the files
 * the plan's tasks name; workflow records are bound separately. A commit is always this build's
 * word, wherever it lands (a review fix may touch a file no task named); work in progress outside
 * the plan's files may be another session's, and must not expire a run.
 */
export async function buildRevision(ctx: Ctx, task: Task): Promise<string> {
  if (task.stage === "verify" && (await hasReviewCandidate(ctx, task)))
    return reviewCandidateRevision(ctx, task)
  const scope = await resolveScope(ctx, task)
  // The Cockpit asks on every refresh, and the diff below runs each file through its diff driver
  // (git-crypt's textconv): the revision is kept by what it was read from, and read again only
  // when any of that changed.
  const inputs = await revisionInputs(ctx, task, scope)
  const seen = inputs?.seen ?? null
  const kept = revisions.get(ctx.git) ?? new Map<string, { seen: string; revision: string }>()
  revisions.set(ctx.git, kept)
  const saves = typeof task.runtimeDir === "string" && task.runtimeDir !== ""
  const known =
    kept.get(task.dir) ?? (seen !== null && saves ? await savedRevision(ctx, task) : undefined)
  if (seen !== null && known?.seen === seen) {
    kept.set(task.dir, known)
    return known.revision
  }
  const revision = await readRevision(ctx, task, scope, inputs?.submodules ?? [])
  if (seen !== null) {
    kept.set(task.dir, { seen, revision })
    if (saves && (await ctx.fs.exists(task.runtimeDir)))
      await ctx.fs
        .atomicWrite(savedRevisionPath(task), `${JSON.stringify({ seen, revision })}\n`)
        .catch(() => {})
  }
  return revision
}
