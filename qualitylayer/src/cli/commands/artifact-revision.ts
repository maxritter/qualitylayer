// `artifact inspect` and `pull` with `--revision`: an earlier version, read without restoring it.

import { dirname, resolve } from "node:path"
import { revisionSource } from "../../core/artifact/revision-page.ts"
import type { ArtifactHome } from "../../core/artifact/store.ts"
import { siblingPage } from "../../core/artifact/workspace.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { type ArtifactFlags, badArgs, locateArtifact, type Where } from "./artifact-shared.ts"

export async function writePullOutput(
  ctx: Ctx,
  outFlag: string | true | undefined,
  html: string,
): Promise<Result<string>> {
  if (typeof outFlag !== "string") return badArgs("--out names the HTML file to write")
  const path = resolve(ctx.env.cwd(), outFlag)
  if (await ctx.fs.exists(path))
    return badArgs("The output already exists; choose a new output path")
  await ctx.fs.mkdir(dirname(path))
  await ctx.fs.writeFile(path, html, { exclusive: true })
  return ok(path)
}

/** The page's file, also of a page the folder no longer has. */
async function revisionFile(
  ctx: Ctx,
  at: Where,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<{ home: ArtifactHome; file: string }>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const { home, entry } = found.data
  const file = flags.page === undefined ? entry.file : siblingPage(entry.file, String(flags.page))
  return file ? ok({ home, file }) : badArgs("Use --page <file.html> with a folder artifact.")
}

export async function revisionCmd(
  ctx: Ctx,
  at: Where,
  sub: string,
  name: string,
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const { revision: id, page, out } = flags
  if (typeof id !== "string" || page === true)
    return badArgs("--revision takes an id from artifact history")
  const target = await revisionFile(ctx, at, name, flags)
  if (!target.ok) return target
  const { home, file } = target.data
  const kept = await revisionSource(ctx, home, file, id)
  if (!kept.ok || sub === "inspect") return kept.ok ? ok({ ...kept.data, id }) : kept
  const written = await writePullOutput(ctx, out, kept.data.html)
  return written.ok ? ok({ file, path: written.data, revision: kept.data.revision, id }) : written
}
