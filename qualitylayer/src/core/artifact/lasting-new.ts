// A new lasting artifact from nothing: New artifact in the Artifacts place. It is kept like any other
// artifact (`keepArtifact`), from one page that holds its name and how to begin, so the name,
// title, link and caps checks are the same.

import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Ctx, Result } from "../../ctx.ts"
import { fillArtifact, type KeepResult } from "./format.ts"
import { keepArtifact } from "./lasting-write.ts"

export const BLANK = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{{TITLE}}</title>
<meta name="description" content="{{PURPOSE}}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; padding: 48px; font: 15px/1.5 system-ui, sans-serif; }
</style>
</head>
<body>
<h1>{{TITLE}}</h1>
<p>Empty so far. Tell the agent what to draw, or choose Edit and type here.</p>
</body>
</html>
`

export type NewLastingInput = { name: string; title: string; purpose: string }

/** Make `.qualitylayer/artifacts/<name>/` in `root` with one blank `index.html`. An existing name is refused. */
export async function newLastingArtifact(
  ctx: Ctx,
  root: string,
  input: NewLastingInput,
): Promise<Result<KeepResult>> {
  const staging = await mkdtemp(join(tmpdir(), "ql-new-artifact-"))
  try {
    const page = join(staging, "blank.html")
    const title = input.title.replace(/\s+/g, " ").trim()
    await writeFile(page, fillArtifact(BLANK, title, input.purpose.replace(/\s+/g, " ").trim()))
    return await keepArtifact(ctx, root, page, { ...input, where: "repository" })
  } finally {
    await rm(staging, { recursive: true, force: true })
  }
}
