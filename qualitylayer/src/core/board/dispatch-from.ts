// The commit a part of a large change starts from: one that holds everything the part waits for, or none yet.

import type { Ctx } from "../../ctx.ts"
import { currentBranch } from "../git/repo.ts"
import { type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { type LandingState, landingState } from "../ship/landing.ts"
import { landedBy } from "../ship/landing-change.ts"
import { commitOf, isAncestor, mergedBy } from "../ship/landing-git.ts"
import { type LandingRecord, readRecord } from "../ship/landing-record.ts"
import { branchTip } from "../ship/landing-state.ts"
import { readPullRequestRecord } from "../ship/pr-record.ts"
import type { Task } from "../task/store.ts"
import { repositoryOf } from "./dispatch-place.ts"
import { linkedTask } from "./progress.ts"
import type { BoardCard, BoardState, RemoteTaskBinding } from "./types.ts"

type Parent = {
  task: Task
  state: LandingState
  record: LandingRecord | null
  tip: string | null
  /** The commit its pull request became on the host, whatever was changed there since. */
  merged: string | null
}

/** A shipped task whose checkout was removed after its merge is read from its records and its repository. */
async function shippedTask(ctx: Ctx, repo: RepoRef, parent: BoardCard, ref: string): Promise<Task> {
  const task = await linkedTask(ctx, repo, ref)
  if (task?.stage === "shipped") return task
  const [repoId = "", slug = ""] = ref.split("~")
  const { root } = await repositoryOf(ctx, repo, { id: parent.id, repository: repoId })
  const dir = taskDir(root, slug)
  const gone = { repoId, slug, dir, repoRoot: root, runtimeDir: taskRuntimeDir(ctx, repoId, slug) }
  return { ...gone, title: parent.title, stage: "shipped", type: "feature", created: 0 } as Task
}

async function parentOf(ctx: Ctx, task: Task): Promise<Parent | null> {
  const state = await landingState(ctx, task)
  if (state === null) return null
  const kept = await readRecord(ctx, task)
  return {
    ...{ task, state, record: kept, tip: kept ? await branchTip(ctx, task, kept) : null },
    merged: (await readPullRequestRecord(ctx, task))?.mergeCommit ?? null,
  }
}

/** Landed, or there was nothing to land. */
const settled = ({ state }: Parent) => state.state === "landed" || state.unchanged === true

/** Git cannot show where it is: the person said it landed, it is from before the record, or changed nothing. */
const unseen = ({ state: { unchanged, how } }: Parent) =>
  unchanged === true || how === "person" || how === "legacy"

async function holds(ctx: Ctx, parent: Parent, commit: string): Promise<boolean> {
  const { task, record, tip, merged } = parent
  if (unseen(parent) || record === null) return unseen(parent)
  if (merged !== null && (await isAncestor(ctx, task.repoRoot, merged, commit))) return true
  const how = await landedBy(ctx, task, record, tip, [commit])
  return how === "contains" || how === "same-tree"
}

/** The commit another machine said it shipped; null where it is none. */
export const shippedCommitOf = ({ shippedCommit = "" }: RemoteTaskBinding) =>
  /^[0-9a-f]{7,64}$/i.test(shippedCommit) ? shippedCommit : null

/** Whether the commit holds what another machine shipped. Until that is fetched, git cannot say so. */
async function holdsRemote(ctx: Ctx, root: string, remote: RemoteTaskBinding, commit: string) {
  const approvedHead = shippedCommitOf(remote)
  if (approvedHead === null) return false
  const work = { approvedHead, base: remote.branch, branch: null }
  const how = await mergedBy(ctx, root, work, null, [commit])
  return how === "contains" || how === "same-tree"
}

type Place = {
  root: string
  branch: string | null
  parents: Parent[]
  /** What other machines shipped in this repository. */
  remotes: RemoteTaskBinding[]
}

async function firstHolding(ctx: Ctx, { root, parents, remotes }: Place, refs: string[]) {
  for (const ref of refs) {
    const commit = await commitOf(ctx, root, ref)
    if (commit === null) continue
    const held = await Promise.all([
      ...parents.map((parent) => holds(ctx, parent, commit)),
      ...remotes.map((remote) => holdsRemote(ctx, root, remote, commit)),
    ])
    if (held.every(Boolean)) return commit
  }
  return null
}

/** The branch as the remote has it, and shipped commits it does not hold as such, after a squash. */
async function fetchShipped(ctx: Ctx, { root, remotes }: Place, branch: string) {
  await ctx.git.run(root, ["fetch", "origin", "--", branch])
  for (const commit of remotes.flatMap((remote) => shippedCommitOf(remote) ?? []))
    if ((await commitOf(ctx, root, commit)) === null)
      await ctx.git.run(root, ["fetch", "origin", "--", commit])
}

/**
 * The first commit that holds the approved work of all a part waits for in this repository: its branch here,
 * that branch on the remote, or the approved commit of one of them. Null while nothing holds them all, such
 * as two approved side by side and not merged yet, or one another machine has not pushed.
 */
async function startFrom(ctx: Ctx, place: Place) {
  const { branch, parents } = place
  const here = branch === null ? "HEAD" : `refs/heads/${branch}`
  const local = await firstHolding(ctx, place, [here])
  if (local !== null) return local
  // What was merged on the host is not in this clone until it is fetched.
  if (branch !== null && parents.every(settled)) await fetchShipped(ctx, place, branch)
  const approved = parents.flatMap(({ record }) => record?.approvedHead ?? [])
  return firstHolding(ctx, place, [`refs/remotes/origin/${branch}`, ...approved])
}

/** What other machines shipped in the repository at `place`: each machine has an id of its own for it. */
async function shippedElsewhere(ctx: Ctx, repo: RepoRef, place: RepoRef, cards: BoardCard[]) {
  const found = await Promise.all(
    cards.map(async (card) =>
      card.remote && (await repositoryOf(ctx, repo, card)).id === place.id ? card.remote : [],
    ),
  )
  return found.flat()
}

/**
 * Where a part can start now, or what it still waits for: in the same repository approved and committed, in
 * another one landed. Null while one of them has not shipped.
 */
export async function partStart(
  ctx: Ctx,
  repo: RepoRef,
  board: Pick<BoardState, "cards">,
  card: BoardCard,
): Promise<{ place: RepoRef; commit: string } | { waits: string } | null> {
  const named = (card.dependsOn ?? []).map((id) => board.cards.find((one) => one.id === id))
  const cards = named.filter((one) => one?.state === "shipped") as BoardCard[]
  if (cards.length < named.length) return null
  const place = await repositoryOf(ctx, repo, card)
  const tasks = await Promise.all(
    cards.flatMap((one) => (one.task && !one.remote ? shippedTask(ctx, repo, one, one.task) : [])),
  )
  const read = await Promise.all(tasks.map((task) => parentOf(ctx, task)))
  const parents = read.filter((parent) => parent !== null)
  const beside = parents.filter(({ task }) => task.repoId === place.id)
  const ready =
    parents.length === tasks.length &&
    parents.every((parent) => beside.includes(parent) || settled(parent))
  const branch = card.branch ?? (await currentBranch(ctx, place.root))
  const remotes = await shippedElsewhere(ctx, repo, place, cards)
  const from = { root: place.root, branch, parents: beside, remotes }
  const commit = ready ? await startFrom(ctx, from) : null
  if (commit !== null) return { place, commit }
  const names = cards.map(({ title }) => title).join(" and ")
  return {
    waits: `Waits for ${names} on ${remotes.length > 0 ? "origin/" : ""}${branch ?? "HEAD"}`,
  }
}
