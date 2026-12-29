// The patch of a joined part (workflow-net.ts): everything between the text before its first version and
// the text after its last.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { keep } from "./workflow-live-git.ts"
import { type Budget, readSides } from "./workflow-live-source.ts"
import { type OwnedPart, patchCounts } from "./workflow-parts.ts"
import { renamePatch } from "./workflow-unattributed.ts"
import { workingSource } from "./working-records.ts"

/** Git's own name for a tree without files, in either object format. */
export const EMPTY_TREE = {
  40: "4b825dc642cb6eb9a060e54bf8d69288fbee4904",
  64: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
} as const

const PATCH_BYTES = 8 * 1024 * 1024

const patches = new Map<string, { patch: string; additions: number; deletions: number }>()

/** Commits alone keep Git's own patch between them, which also says that a file is binary. */
function commitRange(part: OwnedPart): [string, string] | null {
  const chain = part.net ?? []
  const first = chain[0]?.commit
  const last = chain.at(-1)?.commit
  if (!first || !last || part.view.from || !chain.every((each) => each.commit)) return null
  if (part.before !== null) return [`${first}^`, last]
  return [EMPTY_TREE[last.length === 64 ? 64 : 40], last]
}

async function committedPatch(ctx: Ctx, task: Task, range: [string, string], path: string) {
  const read = await ctx.git.run(
    task.repoRoot,
    [
      "diff",
      "--no-color",
      "--no-ext-diff",
      "--textconv",
      "--no-renames",
      "--src-prefix=a/",
      "--dst-prefix=b/",
      ...range,
      "--",
      `:(literal)${path}`,
    ],
    { maxOutputBytes: PATCH_BYTES },
  )
  if (read.code !== 0) throw new Error("The file's own commits could not be compared")
  return read.stdout
}

/** The joined part with its patch, from the text before the first version to the text after the last. */
export async function readNetPart(
  ctx: Ctx,
  task: Task,
  part: OwnedPart,
  budget: Budget,
): Promise<OwnedPart> {
  // Saved history the person cleared is gone, whatever patch of it is still in memory.
  for (const side of [part.before, part.after])
    if (side?.kind === "working") await workingSource(ctx, side.hash, budget.left)
  const known = patches.get(part.view.stamp)
  if (known) return { ...part, patch: known.patch, view: { ...part.view, ...counts(known) } }
  const { path, from } = part.view
  const range = commitRange(part)
  const read = range
    ? await committedPatch(ctx, task, range, path)
    : renamePatch(await readSides(ctx, task, part, budget), {
        path,
        ...(from ? { from } : {}),
        before: part.before?.hash ?? null,
        after: part.after?.hash ?? null,
      })
  // Two texts Git reads as equal (line endings a filter changes): the file is named, without lines.
  const patch = read === "" ? `diff --git a/${path} b/${path}\n` : read
  const found = { patch, ...patchCounts(patch) }
  if (Buffer.byteLength(patch) <= 512 * 1024) keep(patches, part.view.stamp, found, 64)
  return { ...part, patch, view: { ...part.view, ...counts(found) } }
}

const counts = ({ additions, deletions }: { additions: number; deletions: number }) => ({
  additions,
  deletions,
})
