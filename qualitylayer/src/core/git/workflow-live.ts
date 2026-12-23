// Files a task's sessions edited without an exact saved edit (an agent the capture cannot follow, a
// shell edit, an approved second checkout): read from the checkout itself, HEAD (or the file as the
// build found it) against the working tree. Each side is bound to its hash and re-checked on read.

import { basename } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { readBuildStart } from "./build-start.ts"
import { approvedCheckouts } from "./implement-repository.ts"
import { ownEdits } from "./session-edits.ts"
import { blobOf, type Head, headEntries, ignoredPaths } from "./workflow-live-git.ts"
import { type Budget, readCurrent, readLivePart, unchanged } from "./workflow-live-source.ts"
import type { OwnedPart, PartSource } from "./workflow-parts.ts"
import { workingPath } from "./working-capture.ts"
import { WORKING_VIEW_DIFFS_MAX } from "./working-limits.ts"
import { digest, workingTaskKey } from "./working-records.ts"
import { workFileState } from "./worktree-status.ts"

export { partSourceText } from "./workflow-live-source.ts"

export type Checkout = { root: string; id: string; prefix: string }

const LIVE_FILES_MAX = 200
const UNREADABLE = "Working source is unavailable or exceeds the reading limit."

/** `baseline`: the blob the build-start record stored for a file already changed then. */
export type Candidate = {
  checkout: Checkout
  path: string
  head: Head | null
  baseline?: string
  /** An object name of the repository, for its hash format, where the file itself has none yet. */
  like?: string
}

function beforeOf({ checkout, path, head, baseline }: Candidate): PartSource | null {
  if (!head) return null
  if (!/^100[0-7]{3}$/.test(head.mode)) throw new Error("Not a regular file")
  return {
    kind: "git",
    hash: baseline ?? head.hash,
    mode: head.mode,
    path,
    ...(checkout.prefix ? { root: checkout.root } : {}),
  }
}

async function livePart(
  ctx: Ctx,
  task: Task,
  row: Candidate,
  budget: Budget,
): Promise<OwnedPart | null> {
  const { checkout, path } = row
  const before = beforeOf(row)
  const text = await readCurrent(ctx, checkout.root, path, budget)
  if (await unchanged(ctx, task, before, text, budget)) return null
  const blob = text === null ? "" : blobOf(text, row.head?.hash ?? row.like)
  const after: PartSource | null =
    text === null ? null : { kind: "checkout", hash: digest(text), blob, root: checkout.root, path }
  const stamp = digest(
    JSON.stringify([workingTaskKey(task), "live", checkout.root, path, before?.hash, after?.hash]),
  )
  return {
    live: { root: checkout.root, path },
    view: {
      id: stamp,
      stamp,
      path: `${checkout.prefix}${path}`,
      status: before === null ? "A" : after === null ? "D" : "M",
      additions: null,
      deletions: null,
      kind: "working",
      label: "Working tree",
    },
    patch: "",
    before,
    after,
  }
}

async function candidatesOf(
  ctx: Ctx,
  task: Task,
  checkout: Checkout,
  skip: ReadonlySet<string>,
): Promise<Candidate[]> {
  const own = (await ownEdits(ctx, checkout, task.slug)).filter(
    (path) =>
      workingPath(checkout.root, checkout.root, path) === path &&
      !skip.has(`${checkout.prefix}${path}`),
  )
  return liveCandidates(ctx, task, checkout, own)
}

/** What `paths` of a checkout are compared with: `rev`, or the file as the build found it. */
export async function liveCandidates(
  ctx: Ctx,
  task: Task,
  checkout: Checkout,
  paths: string[],
  rev = "HEAD",
): Promise<Candidate[]> {
  if (paths.length === 0) return []
  const heads = await headEntries(ctx, checkout.root, paths, rev)
  const ignored = await ignoredPaths(
    ctx,
    checkout.root,
    paths.filter((path) => !heads.has(path)),
  )
  const baseline = checkout.prefix === "" ? await readBuildStart(ctx, task) : null
  const rows: Candidate[] = []
  const like = heads.values().next().value?.hash
  for (const path of paths) {
    if (ignored.has(path)) continue
    const head = heads.get(path) ?? null
    // Changed before the build and untouched since: never this task's (`addUnattributed` says so).
    const started = baseline?.state[path]
    if (started !== undefined && (await workFileState(checkout.root, path)) === started) continue
    const blob = baseline?.blobs?.[path]
    rows.push({
      checkout,
      path,
      head,
      ...(head && blob ? { baseline: blob } : {}),
      ...(like ? { like } : {}),
    })
  }
  return rows
}

/** The task's checkout, then each approved second checkout under its folder name (first of a name). */
async function checkoutsOf(ctx: Ctx, task: Task): Promise<Checkout[]> {
  const checkouts: Checkout[] = [{ root: task.repoRoot, id: task.repoId, prefix: "" }]
  const prefixes = new Set<string>()
  for (const extra of await approvedCheckouts(ctx, task).catch(() => [])) {
    const prefix = `${basename(extra.root)}/`
    if (prefixes.has(prefix)) continue
    prefixes.add(prefix)
    checkouts.push({ root: extra.root, id: extra.id, prefix })
  }
  return checkouts
}

async function checkoutParts(
  ctx: Ctx,
  task: Task,
  rows: Candidate[],
  found: OwnedPart[],
  state: { pending: Map<string, string>; budget: Budget },
) {
  for (const row of rows) {
    const shown = `${row.checkout.prefix}${row.path}`
    if (found.length >= LIVE_FILES_MAX) {
      state.pending.set(shown, UNREADABLE)
      continue
    }
    try {
      const part = await livePart(ctx, task, row, state.budget)
      state.pending.delete(shown)
      if (part) found.push(part)
    } catch {
      state.pending.set(shown, UNREADABLE)
    }
  }
}

async function withPatches(
  ctx: Ctx,
  task: Task,
  found: OwnedPart[],
  pending: Map<string, string>,
): Promise<OwnedPart[]> {
  const shown: OwnedPart[] = []
  const reads = { left: 4 * 1024 * 1024 }
  for (const part of found) {
    try {
      shown.push(await readLivePart(ctx, task, part, reads))
    } catch {
      pending.set(part.view.path, UNREADABLE)
    }
  }
  return shown
}

/** The parts of files read from one checkout, with their patches when asked and few enough to draw. */
export async function livePartsOf(
  ctx: Ctx,
  task: Task,
  rows: Candidate[],
  pending: Map<string, string>,
  options: { patches: boolean },
): Promise<OwnedPart[]> {
  const found: OwnedPart[] = []
  await checkoutParts(ctx, task, rows, found, { pending, budget: { left: 4 * 1024 * 1024 } })
  return options.patches && found.length <= WORKING_VIEW_DIFFS_MAX
    ? withPatches(ctx, task, found, pending)
    : found
}

/**
 * Own-edited files of the task's checkout and of each approved second checkout (shown under that
 * checkout's folder name) that no exact saved edit covers. `skip` names paths already shown exactly.
 */
export async function liveParts(
  ctx: Ctx,
  task: Task,
  skip: ReadonlySet<string>,
  pending: Map<string, string>,
  options: { patches: boolean },
): Promise<OwnedPart[]> {
  const state = { pending, budget: { left: 4 * 1024 * 1024 } }
  const found: OwnedPart[] = []
  for (const checkout of await checkoutsOf(ctx, task)) {
    let rows: Candidate[]
    try {
      rows = await candidatesOf(ctx, task, checkout, skip)
    } catch {
      pending.set(checkout.prefix || "Working tree", UNREADABLE)
      continue
    }
    await checkoutParts(ctx, task, rows, found, state)
  }
  if (!options.patches || found.length > WORKING_VIEW_DIFFS_MAX) return found
  return withPatches(ctx, task, found, pending)
}

/** The live parts beside the exact saved edits `working` already shows, added to `parts`. */
export async function liveBeside(
  ctx: Ctx,
  task: Task,
  working: OwnedPart[],
  state: { parts: Map<string, OwnedPart>; pending: Map<string, string> },
  options: { patches: boolean },
): Promise<OwnedPart[]> {
  const exact = new Set(
    working
      .filter((part) => !part.unavailable)
      .flatMap((part) => (part.view.from ? [part.view.path, part.view.from] : [part.view.path])),
  )
  const live = await liveParts(ctx, task, exact, state.pending, options)
  for (const part of live) state.parts.set(part.view.stamp, part)
  return live
}
