// A structured design: the files the design's own reader knows, and its screens as pages.

import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { DESIGN_ENTRY, LASTING_CONFIG } from "../artifact/format.ts"
import { type LastingConfig, parseLastingConfig } from "../artifact/lasting-config.ts"
import { listFiles } from "../artifact/lasting-files.ts"
import { commentsHolder } from "../artifact/store.ts"
import { designExportPages } from "../design/export-html.ts"
import { orderedScreens } from "../design/screens.ts"
import { readDesignDir } from "../design/store.ts"
import { readComments } from "../gate/comments.ts"
import { textFile } from "./bundle.ts"
import { cleanerFor } from "./clean.ts"
import { openComments } from "./comments.ts"
import type { Gathered, SharedArtifact } from "./gather.ts"
import { DESIGN_FILE, sharedPath } from "./paths.ts"

const SCREENS_SHOWN = 16
/** The title and purpose a design outside the Library keeps beside its files. */
async function ownConfig(dir: string): Promise<LastingConfig | null> {
  const text = await readFile(join(dir, LASTING_CONFIG), "utf8").catch(() => "")
  const config = parseLastingConfig(text)
  return config.ok ? config.data : null
}

export async function gatherDesign(
  ctx: Ctx,
  { home, entry, lasting }: SharedArtifact,
  roots: readonly string[],
): Promise<Result<Gathered>> {
  const dir = dirname(entry.path)
  const design = await readDesignDir(dir, dir)
  if (!design.ok) return design
  const listed = await listFiles(dir)
  if (!listed.ok) return listed
  const clean = cleanerFor(ctx, roots)
  const files = await Promise.all(
    listed.data
      .filter((path) => DESIGN_FILE.test(path) && sharedPath(path))
      .map(async (path) => textFile(path, clean(await readFile(join(dir, path), "utf8")))),
  )
  const config = lasting?.config ?? (await ownConfig(dir))
  const title = clean(config?.title ?? entry.name)
  const screens = orderedScreens(design.data.model)
  const states = screens
    .slice(0, SCREENS_SHOWN)
    .map(({ id }) => ({ screenId: id, fidelity: "high" as const, playHotspots: false }))
  const readable = designExportPages(title, design.data.model, states)
  return ok({
    kind: "artifact",
    shape: "design",
    title,
    purpose: clean(config?.purpose ?? ""),
    entry: DESIGN_ENTRY,
    files,
    canvases: [],
    documents: [],
    designs: [],
    comments: openComments(
      await readComments(ctx, commentsHolder(ctx, home)),
      new Set([entry.file]),
      clean,
    ),
    omitted: [],
    readable: readable.map((page) => ({ ...page, html: clean(page.html) })),
    hidden: screens.length - readable.length,
  })
}
