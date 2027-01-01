// Where a part of a large change builds: in which repository, from which commit, and the copy of the
// repository it gets for itself, so parts that wait for nothing of each other run side by side.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import { registeredProjects } from "../../server/project-registry.ts"
import { currentBranch } from "../git/repo.ts"
import { type RepoRef, resolveRepo } from "../paths.ts"
import { nativeWorktree } from "../run/worktree.ts"
import { type LandingState, landingState } from "../ship/landing.ts"
import { landedBy } from "../ship/landing-change.ts"
import { commitOf } from "../ship/landing-git.ts"
import { type LandingRecord, readRecord } from "../ship/landing-record.ts"
import { branchTip } from "../ship/landing-state.ts"
import type { Task } from "../task/store.ts"
import type { BoardCard } from "./types.ts"

const at = (ctx: Ctx, root: string): Ctx => ({
  ...ctx,
  env: { cwd: () => root, get: (key) => ctx.env.get(key) },
})

async function repoAt(ctx: Ctx, root: string): Promise<RepoRef> {
  const found = await resolveRepo(at(ctx, root))
  if (!found.ok) throw Error(found.error.message)
  return found.data
}

/** The repository a part names, by its id or name from `projects list`; else the Board's own. */
export async function repositoryOf(ctx: Ctx, repo: RepoRef, card: BoardCard): Promise<RepoRef> {
  const { repository: named } = card
  if (named === undefined || named === repo.id) return repo
  const found = (await registeredProjects(ctx)).filter(({ id, name }) => [id, name].includes(named))
  const [root] = found.length === 1 ? (found[0]?.paths ?? []) : []
  if (root === undefined || !(await ctx.fs.exists(root)))
    throw Error(
      `${card.id} builds in ${named}, which ${found.length > 1 ? "is the name of several repositories here" : "is no repository QualityLayer knows here"}. \`qualitylayer projects list\` has their ids; \`projects add <folder>\` adds one.`,
    )
  return repoAt(ctx, root)
}

type Parent = { task: Task; state: LandingState; record: LandingRecord | null; tip: string | null }

async function parentOf(ctx: Ctx, task: Task): Promise<Parent | null> {
  const state = await landingState(ctx, task)
  if (state === null) return null
  const kept = await readRecord(ctx, task)
  return { task, state, record: kept, tip: kept ? await branchTip(ctx, task, kept) : null }
}

/** Landed, or there was nothing to land. */
const settled = ({ state }: Parent) => state.state === "landed" || state.unchanged === true

/** Git cannot show where it is: the person said it landed, it is from before the record, or changed nothing. */
const unseen = ({ state: { unchanged, how } }: Parent) =>
  unchanged === true || how === "person" || how === "legacy"

async function holds(ctx: Ctx, parent: Parent, commit: string): Promise<boolean> {
  const { task, record, tip } = parent
  if (unseen(parent) || record === null) return unseen(parent)
  const how = await landedBy(ctx, task, record, tip, [commit])
  return how === "contains" || how === "same-tree"
}

async function firstHolding(ctx: Ctx, root: string, refs: string[], parents: Parent[]) {
  for (const ref of refs) {
    const commit = await commitOf(ctx, root, ref)
    if (commit === null) continue
    const held = await Promise.all(parents.map((parent) => holds(ctx, parent, commit)))
    if (held.every(Boolean)) return commit
  }
  return null
}

/**
 * The commit a part starts from, the first that holds the approved work of all it waits for in this
 * repository: its branch here, that branch on the remote, or the approved commit of one of them. Null
 * while nothing holds them all, such as two approved side by side and not merged yet.
 */
async function startFrom(ctx: Ctx, root: string, card: BoardCard, parents: Parent[]) {
  const branch = card.branch ?? (await currentBranch(ctx, root))
  const here = branch === null ? "HEAD" : `refs/heads/${branch}`
  const there = `refs/remotes/origin/${branch}`
  const local = await firstHolding(ctx, root, [here], parents)
  if (local !== null) return local
  if (branch !== null && parents.every(settled)) {
    // A request merged on the host is not in this clone until it is fetched.
    await ctx.git.run(root, ["fetch", "origin", "--", branch]).catch(() => null)
    const landedHere = parents.every((parent) => unseen(parent) || parent.state.base === branch)
    if (landedHere) return (await commitOf(ctx, root, there)) ?? commitOf(ctx, root, here)
  }
  const approved = parents.flatMap(({ record }) => record?.approvedHead ?? [])
  return firstHolding(ctx, root, [there, ...approved], parents)
}

/**
 * Where a part can start now, or null while something it waits for is not there: approved and committed
 * in the same repository, landed in another one. `tasks` are the shipped tasks it waits for.
 */
export async function partStart(
  ctx: Ctx,
  repo: RepoRef,
  card: BoardCard,
  tasks: Task[],
): Promise<{ place: RepoRef; commit: string } | null> {
  const place = await repositoryOf(ctx, repo, card)
  const parents = await Promise.all(tasks.map((task) => parentOf(ctx, task)))
  if (!parents.every((parent) => parent !== null)) return null
  const beside = parents.filter(({ task }) => task.repoId === place.id)
  if (!parents.every((parent) => beside.includes(parent) || settled(parent))) return null
  const commit = await startFrom(ctx, place.root, card, beside)
  return commit === null ? null : { place, commit }
}

/** The name a part's copy is kept under in `runs/`, where its setup writes its log. */
export const copyRun = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 24)

/** A worktree and branch of the part's own. */
export async function openCopy(
  ctx: Ctx,
  { place, commit }: { place: RepoRef; commit: string },
  { key, title }: { key: string; title: string },
): Promise<RepoRef> {
  const made = await nativeWorktree(ctx, place.root, copyRun(key), title, { baseRef: commit })
  return repoAt(ctx, made.cwd)
}

/** A copy whose task could not be made holds nothing: a retry makes its own. */
export async function dropCopy(ctx: Ctx, place: RepoRef, { root }: RepoRef): Promise<void> {
  const branch = await currentBranch(ctx, root)
  await ctx.git.run(place.root, ["worktree", "remove", "--force", "--", root])
  if (branch !== null) await ctx.git.run(place.root, ["branch", "-D", "--", branch])
}
