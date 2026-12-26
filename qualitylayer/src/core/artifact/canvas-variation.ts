// The page a variation holds: its own earlier and later texts, and the files a folder's page needs with it.

import { dirname } from "node:path"
import { reactRuntime } from "../../server/react-runtime.ts"
import { withoutNotice } from "../../workflow/notice.ts"
import type { SavedVariation } from "./canvas-steps.ts"
import type { OpenCanvas } from "./canvas-store.ts"
import { packArtifactPage } from "./pack.ts"
import { checkedPath, readArtifactSource, sourceRevision } from "./workspace.ts"

const sizeOf = (texts: readonly string[]) => texts.reduce((n, h) => n + Buffer.byteLength(h), 0)

export function revise(v: SavedVariation, kind: unknown, html?: string) {
  v.previous ??= []
  v.next ??= []
  const [from, to] = kind === "undoEdit" ? [v.previous, v.next] : [v.next, v.previous]
  const next = html ?? from.pop()
  if (next === undefined) throw Error("No earlier change to restore.")
  if (html !== undefined) from.length = 0
  to.push(v.html)
  while (to.length > 20 || sizeOf(to) > 4_000_000) to.shift()
  v.html = next
  v.revision = sourceRevision(next)
}

async function packVariation(dir: string, page: string, html: string) {
  const packed = await packArtifactPage(dir, page, reactRuntime, () => withoutNotice(html))
  if (!packed.ok) throw Error(packed.error.message)
  if (packed.data.omissions.length)
    throw Error("Resolve missing page assets before creating this variation.")
  return packed.data.html
}

/** A variation of a folder's page stands alone: the files beside the page go into it. */
export async function packFork({ ctx, home, file, saved, source }: OpenCanvas, page: string) {
  const fork = saved.variations.at(-1)
  if (!fork) throw Error("Select the original design again.")
  const dir = dirname(await checkedPath(ctx, home, file))
  const packed = await packVariation(dir, page, fork.html)
  if (fork.previous?.length)
    fork.previous = [await packVariation(dir, page, fork.previous[0] ?? "")]
  const again = await readArtifactSource(ctx, home, file)
  if (!again.ok || again.data.revision !== source.revision)
    throw Error("The page changed while preparing this variation. Reopen the canvas.")
  fork.html = packed
  fork.revision = sourceRevision(packed)
}
