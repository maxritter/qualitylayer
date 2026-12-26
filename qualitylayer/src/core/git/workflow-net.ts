// One net diff per file. A build writes a file many times: saved edits, then a commit, then more edits.
// Read on their own those are a stack of patches in which a finding has no line of its own. Versions that
// follow each other without a gap become one part, from the text before the first to the text after the
// last. Where someone else's edit lies in between, the parts stay apart, so it is never shown as ours.

import type { Ctx } from "../../ctx.ts"
import { lineTotal } from "../review/line-counts.ts"
import type { WalkFile } from "../review/walkthrough.ts"
import type { Task } from "../task/store.ts"
import { sourceHash } from "./workflow-coverage.ts"
import { blobOf, keep } from "./workflow-live-git.ts"
import type { Budget } from "./workflow-live-source.ts"
import type { OwnedPart, PartSource } from "./workflow-parts.ts"
import { WORKFLOW_BYTE_BUDGET } from "./workflow-saved.ts"
import { digest, workingSource } from "./working-records.ts"

const NET_LABEL = "All edits"
/** The blob a saved edit's text would be, by the text's digest: content that never changes. */
const savedBlobs = new Map<string, string>()

const regular = (source: PartSource | null) =>
  source === null || source.kind !== "git" || /^100[0-7]{3}$/.test(source.mode)

type Compare = { ctx: Ctx; task: Task; budget: Budget }

/** Whether two recorded sides hold the same text. Git is asked only when their names cannot say it. */
async function sameText(c: Compare, a: PartSource | null, b: PartSource | null): Promise<boolean> {
  if (a === null || b === null) return a === b
  if (a.kind === "git" && b.kind === "git") return a.hash === b.hash
  if (a.kind !== "git" && b.kind !== "git") return a.hash === b.hash
  const [git, saved] = a.kind === "git" ? [a, b] : [b, a]
  if (saved.kind === "checkout" && saved.blob !== undefined) return saved.blob === git.hash
  return (await sourceHash(c.ctx, c.task, git, c.budget)) === saved.hash
}

async function follows(c: Compare, before: OwnedPart, next: OwnedPart): Promise<boolean> {
  if (![before.before, before.after, next.before, next.after].every(regular)) return false
  if ((next.view.from ?? next.view.path) !== before.view.path) return false
  // A side that cannot be read proves nothing: the versions stay apart.
  return sameText(c, before.after, next.before).catch(() => false)
}

function joined(chain: OwnedPart[]): OwnedPart {
  const first = chain[0] as OwnedPart
  const last = chain.at(-1) as OwnedPart
  const { path } = last.view
  const from = first.view.from ?? first.view.path
  const { before } = first
  const { after } = last
  const renamed = before !== null && from !== path
  const stamp = digest(JSON.stringify(["net", ...chain.map((part) => part.view.stamp)]))
  return {
    net: chain,
    ...(last.live ? { live: last.live } : {}),
    view: {
      id: stamp,
      stamp,
      path,
      ...(renamed ? { from } : {}),
      status: before === null ? "A" : after === null ? "D" : renamed ? "R" : "M",
      additions: null,
      deletions: null,
      kind: chain.some((part) => part.view.kind === "working") ? "working" : "commit",
      label: NET_LABEL,
    },
    patch: "",
    before,
    after,
  }
}

/** The file's versions with every unbroken run of them joined; a run that ends where it began is gone. */
async function netOf(c: Compare, versions: OwnedPart[]): Promise<OwnedPart[]> {
  const chains: OwnedPart[][] = []
  for (const part of versions) {
    const chain = chains.at(-1)
    const last = chain?.at(-1)
    if (chain && last && (await follows(c, last, part))) chain.push(part)
    else chains.push([part])
  }
  const parts: OwnedPart[] = []
  for (const chain of chains) {
    const [only] = chain
    if (chain.length === 1 && only) {
      parts.push(only)
      continue
    }
    const part = joined(chain)
    if (part.view.status === "R") parts.push(part)
    else if (!(await sameText(c, part.before, part.after).catch(() => false))) parts.push(part)
  }
  return parts
}

async function savedBlob(ctx: Ctx, hash: string): Promise<string | undefined> {
  const known = savedBlobs.get(hash)
  if (known !== undefined) return known
  const text = await workingSource(ctx, hash, WORKFLOW_BYTE_BUDGET).catch(() => null)
  if (text === null) return undefined
  const blob = blobOf(text)
  keep(savedBlobs, hash, blob, 4096)
  return blob
}

/**
 * What the file holds now, under a name a commit of the same text does not change: Git's blob name. A
 * Viewed mark and the "newer version" line compare it, so committing a step moves neither.
 */
async function contentOf(ctx: Ctx, after: PartSource | null): Promise<string | undefined> {
  if (after === null) return "gone"
  if (after.kind === "git") return after.hash
  return after.kind === "checkout" ? after.blob : savedBlob(ctx, after.hash)
}

/** `file` with its versions joined, or null when every edit was taken back: nothing of it is changed. */
async function netFile(
  ctx: Ctx,
  task: Task,
  file: WalkFile,
  parts: Map<string, OwnedPart>,
): Promise<WalkFile | null> {
  const versions = (file.parts ?? []).flatMap((view) => parts.get(view.stamp) ?? [])
  const whole = versions.length > 1 && versions.length === file.parts?.length
  const budget = { left: WORKFLOW_BYTE_BUDGET }
  const net = whole ? await netOf({ ctx, task, budget }, versions) : versions
  const last = net.at(-1)
  if (!last) return whole ? null : file
  for (const part of net) if (part.net) parts.set(part.view.stamp, part)
  const content = await contentOf(ctx, last.after)
  const view = net.length < versions.length ? netView(file, net, last) : file
  return content ? { ...view, content } : view
}

/** `files` with one part for each unbroken run of versions; the joined parts are added to `parts`. */
export async function netFiles(
  ctx: Ctx,
  task: Task,
  files: WalkFile[],
  parts: Map<string, OwnedPart>,
): Promise<WalkFile[]> {
  const shown: WalkFile[] = []
  for (const file of files) {
    const net = await netFile(ctx, task, file, parts)
    if (net) shown.push(net)
  }
  return shown
}

function netView(file: WalkFile, net: OwnedPart[], last: OwnedPart): WalkFile {
  const { from: before, ...kept } = file
  const from = net.length === 1 ? last.view.from : before
  const parts = net.map((part) => part.view)
  return {
    ...kept,
    ...(from ? { from } : {}),
    status: last.view.status,
    parts,
    stamp: digest(JSON.stringify(parts.map((part) => part.stamp))),
    additions: lineTotal(parts, "additions"),
    deletions: lineTotal(parts, "deletions"),
  }
}
