// The subcommands that read one page: `inspect`, `pull` and `export`.

import { resolve } from "node:path"
import { adoptionDetails, adoptionRevision } from "../../core/artifact/adoption.ts"
import { folderRevision } from "../../core/artifact/deleted-drafts.ts"
import { mayHoldDiagram } from "../../core/artifact/diagram-look.ts"
import type { LastingRead } from "../../core/artifact/lasting.ts"
import type { ArtifactFile, ArtifactHome } from "../../core/artifact/store.ts"
import { readArtifactSource } from "../../core/artifact/workspace.ts"
import { injectInteractiveThemeToggle } from "../../core/export/theme-toggle.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { withDiagrams } from "../../server/page-diagrams.ts"
import { writePullOutput } from "./artifact-revision.ts"
import {
  type ArtifactFlags,
  AUTHORING_GUIDE,
  registeredSource,
  type Where,
} from "./artifact-shared.ts"
import { inspectTokens } from "./artifact-tokens.ts"

export type WorkspaceInput = {
  sub: string
  name: string
  flags: ArtifactFlags
  /** The names behind the first one. */
  rest?: string[]
  /** The artifact the name was found as; absent for a page that is not there yet, or no longer. */
  foundEntry?: ArtifactFile
}

export const READS: ReadonlySet<string> = new Set(["inspect", "pull", "export"])

const DIAGRAMS_AS_TEXT =
  "Its Mermaid diagrams are text here. `qualitylayer artifact export <name> --out <html>` writes the page with them drawn."

/** `pull` writes the page as it is, `export` with its diagrams drawn and the light and dark switch a reader needs. */
async function writePage(
  ctx: Ctx,
  { sub, flags }: WorkspaceInput,
  file: string,
  source: { html: string; revision: string },
) {
  const exported = sub === "export"
  const html = exported
    ? injectInteractiveThemeToggle((await withDiagrams(ctx, source.html)).html)
    : source.html
  const written = await writePullOutput(ctx, flags.out, html)
  if (!written.ok) return written
  const note = !exported && mayHoldDiagram(html) ? { note: DIAGRAMS_AS_TEXT } : {}
  return ok({ file, path: written.data, revision: source.revision, ...note })
}

export async function readLastingPage(
  ctx: Ctx,
  at: Where,
  lasting: LastingRead,
  selected: ArtifactFile,
  input: WorkspaceInput,
): Promise<Result<unknown>> {
  const read = await registeredSource(ctx, selected)
  if (!read.ok) return read
  if (input.sub === "inspect")
    return ok({
      ...read.data,
      pages: lasting.pages,
      source: lasting.folder,
      authoring: AUTHORING_GUIDE.trim(),
      ...(await inspectTokens(ctx, at.repo.root, selected, input.name, true)),
    })
  const written = await writePage(ctx, input, selected.file, read.data)
  return written.ok ? ok({ ...written.data, source: lasting.folder }) : written
}

/** What `inspect` adds for a page of an artifact that exists: its folder's revision and its tokens. */
async function inspectFound(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  entry: ArtifactFile,
  { name, flags }: WorkspaceInput,
) {
  const folder =
    entry.folder && !flags.page ? { folderRevision: await folderRevision(home, entry.file) } : {}
  const tokens = await inspectTokens(ctx, home.root ?? at.repo.root, entry, name, false)
  return { folder, tokens }
}

export async function readWorkspacePage(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  file: string,
  input: WorkspaceInput,
): Promise<Result<unknown>> {
  const { sub, name, foundEntry } = input
  const read = await readArtifactSource(ctx, home, file)
  if (!read.ok) return read
  if (sub !== "inspect") return writePage(ctx, input, file, read.data)
  const stamp =
    foundEntry && home.scope === "project"
      ? await adoptionRevision(foundEntry, read.data.html)
      : null
  if (stamp && !stamp.ok) return stamp
  const found = foundEntry && (await inspectFound(ctx, at, home, foundEntry, input))
  return ok({
    ...read.data,
    ...found?.folder,
    ...(home.scope === "task" ? { path: resolve(home.dir, file) } : {}),
    authoring: AUTHORING_GUIDE.trim(),
    ...found?.tokens,
    ...(stamp?.ok
      ? {
          adoption_revision: stamp.data,
          ...(await adoptionDetails(ctx, at.repo, name, stamp.data)),
        }
      : {}),
  })
}
