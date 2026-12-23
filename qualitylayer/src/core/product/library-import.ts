import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { type Ctx, err } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import {
  applyMakekitFolder,
  type BeforeMakekitWrite,
  compareMakekitFolder,
  type MakekitOptions,
  type MakekitSelection,
} from "./import-makekit.ts"
import { assertFreeDesign, productSource } from "./library-change.ts"
import { checkpoint, nameOf } from "./library-copies.ts"
import {
  CONTEXT_PATH,
  fingerprint,
  managedDesign,
  readProductFiles,
  type WorkspaceFiles,
} from "./library-files.ts"
import { encode, libraryDir, readSourcePath, writeSourcePath } from "./library-source.ts"
import { contextOf, productIsLinked } from "./library-status.ts"

const held = (message: string) => err({ code: "held", message })

/** The Product identity the applied files will carry, once this checkout is known to match the source. */
async function claimSource(
  ctx: Ctx,
  repo: RepoRef,
  source: string,
  artifact: string,
  previous: WorkspaceFiles,
) {
  const name = nameOf(previous)
  if (name === null && previous.size > 0)
    throw new Error(
      "This checkout contains incomplete Product files. Review them before importing.",
    )
  const context = contextOf(previous)
  if (context?.mode === "linked")
    throw new Error("Switch to an editable copy before applying MakeKit changes.")
  const savedSource = await readSourcePath(ctx, await libraryDir(ctx, repo), context)
  if ((savedSource && savedSource !== source) || (name !== null && !managedDesign(previous)))
    throw new Error("This checkout uses a different Product. Review a switch first.")
  const newId = name === null ? randomUUID() : null
  const sourceKey = context?.sourceKey ?? randomUUID()
  if (!savedSource) await writeSourcePath(ctx, repo, sourceKey, source)
  if (name === null) await assertFreeDesign(repo.root, artifact, previous)
  return { id: context ? context.id : newId, origin: "makekit", artifact, sourceKey }
}

const claimBeforeWrite =
  (ctx: Ctx, repo: RepoRef): BeforeMakekitWrite =>
  async ({ source, artifact, files }) => {
    const previous = await readProductFiles(repo.root)
    const context = await claimSource(ctx, repo, source, artifact, previous)
    files.set(join(repo.root, CONTEXT_PATH), encode(context))
    return async () => {
      if (fingerprint([...(await readProductFiles(repo.root))]) !== fingerprint([...previous]))
        throw new Error("The project's Product changed. Compare again before applying.")
      await checkpoint(ctx, repo, previous, "Updated")
    }
  }

export async function applyMakekitWithLibrary(
  ctx: Ctx,
  repo: RepoRef,
  source: string,
  options: MakekitOptions & MakekitSelection,
) {
  try {
    if (await productIsLinked(repo.root))
      return held("Switch to an editable copy before applying MakeKit changes.")
    const requested = await productSource(repo, source)
    return await applyMakekitFolder(repo.root, requested, options, claimBeforeWrite(ctx, repo))
  } catch (error) {
    return held(error instanceof Error ? error.message : String(error))
  }
}

export async function importMakekitWithLibrary(
  ctx: Ctx,
  repo: RepoRef,
  source: string,
  options: MakekitOptions = {},
) {
  const comparison = await compareMakekitFolder(repo.root, source, options)
  if (!comparison.ok) return comparison
  return applyMakekitWithLibrary(ctx, repo, source, {
    ...options,
    revision: comparison.data.revision,
    select: comparison.data.changes
      .filter(({ state }) => state === "new" || state === "changed")
      .map(({ id }) => id),
  })
}
