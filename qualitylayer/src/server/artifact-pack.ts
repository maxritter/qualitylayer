// A folder artifact's page, packed for the App's frame, for a thumbnail and for `artifact shot`: the core
// packer with the program's own React runtime and the agent's licence notice dropped from the page. It
// runs beside the App: a large page, or one somebody made to be slow, holds up nothing else.

import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { LASTING_CONFIG } from "../core/artifact/format.ts"
import { keptPage, type Packed } from "../core/artifact/pack.ts"
import { FOREIGN_MS, runApart } from "../core/share/foreign.ts"
import type { Result } from "../ctx.ts"
import { reactRuntime } from "./react-runtime.ts"

/** The person's own page may be large and import much. */
const OWN_MS = 60_000

/** Whether the folder says itself that it came from someone else's share. */
async function isFromShare(dir: string): Promise<boolean> {
  const text = await readFile(join(dir, LASTING_CONFIG), "utf8").catch(() => "")
  return /"received":\s*true/.test(text)
}

/** The page with everything it loads. `html` stands in for the page's own text. */
export async function packPage(dir: string, page: string, html?: string): Promise<Result<Packed>> {
  const limitMs = (await isFromShare(dir)) ? FOREIGN_MS : OWN_MS
  const packed = await runApart(limitMs, "pack", { dir, page }, await reactRuntime(), html)
  return packed.ok ? packed.data : packed
}

export const packFolderPage = (
  dir: string,
  page: string,
  source?: { html: string; revision: string },
): Promise<Result<Packed>> =>
  keptPage(dir, page, () => packPage(dir, page, source?.html), source?.revision)
