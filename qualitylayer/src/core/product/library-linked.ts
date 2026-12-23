import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { readMakekitProduct } from "./import-makekit.ts"
import { assertLinkedDesignComplete, makekitEpoch } from "./knowledge-source.ts"
import type { ProductContext } from "./library-files.ts"
import {
  directoryIdentity,
  type LinkedSource,
  libraryDir,
  parseLinkedSource,
  readPrivate,
} from "./library-source.ts"
import { isMakekitInstalled } from "./makekit-availability.ts"

export class ProductLinkAuthorityError extends Error {}

export async function readLinkedProduct(ctx: Ctx, repo: RepoRef, context: ProductContext) {
  const denied = () =>
    new ProductLinkAuthorityError(
      "This project no longer has access to that MakeKit copy. Select the source again.",
    )
  if (!context.sourceKey || !(await isMakekitInstalled(ctx)))
    throw new ProductLinkAuthorityError("Open MakeKit on this machine or choose another Product.")
  let source: LinkedSource | null
  let raw: string | null
  let binding: string
  try {
    const dir = await libraryDir(ctx, repo)
    binding = join(dir, `source-${context.sourceKey}`)
    raw = await readPrivate(ctx, binding, 8192)
    source = parseLinkedSource(raw)
  } catch {
    throw denied()
  }
  if (!source) throw denied()
  try {
    if ((await directoryIdentity(source.folder)) !== source.directory) throw denied()
    const snapshot = await makekitEpoch(source.folder)
    const current = await readMakekitProduct(source.folder)
    await assertLinkedDesignComplete(source.folder, snapshot, current.design)
    if (
      current.sourceDir !== source.folder ||
      current.product.id !== source.product ||
      (await directoryIdentity(source.folder)) !== source.directory ||
      (await readPrivate(ctx, binding, 8192).catch(() => null)) !== raw
    )
      throw denied()
    if ((await makekitEpoch(source.folder)).epoch !== snapshot.epoch)
      throw new Error("The selected source is changing.")
    return current
  } catch (error) {
    if (error instanceof ProductLinkAuthorityError) throw error
    if (
      (error as NodeJS.ErrnoException).code === "EACCES" ||
      (error as NodeJS.ErrnoException).code === "EPERM"
    )
      throw denied()
    throw new Error(
      "The linked MakeKit copy is unavailable or still saving. Retry or select the source again.",
    )
  }
}
