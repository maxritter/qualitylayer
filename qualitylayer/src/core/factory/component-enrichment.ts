// A component descriptor with what only the checkout knows: who uses it and how far Git shares it.
import { isAbsolute, relative, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { ComponentDescriptor } from "../../factory-contracts.ts"
import { collectComponentUsageMap } from "./component-usage.ts"
import { type RawTreeFile, readRepoFolder } from "./components/digest.ts"
import { computeGitVisibility, summarizeFileStates } from "./git-visibility.ts"

/** Null for a folder outside the checkout, as a personal factory's in `~/.qualitylayer`. */
function normalizeRelDirUnderRoot(checkoutRoot: string, relDir: string): string | null {
  if (relDir.startsWith("~/")) return null
  const abs = isAbsolute(relDir) ? resolve(relDir) : resolve(checkoutRoot, relDir)
  const rel = relative(resolve(checkoutRoot), abs).replace(/\\/g, "/")
  if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null
  return rel
}

/** Populates real `usedBy` and `gitShareState` across a list of component descriptors in one batched Git pass. */
export async function enrichComponentDescriptors(
  ctx: Ctx,
  checkoutRoot: string,
  descriptors: readonly ComponentDescriptor[],
): Promise<ComponentDescriptor[]> {
  const usage = await collectComponentUsageMap(ctx, checkoutRoot)
  const pathsByRef = new Map<string, string[]>()
  const allRelPaths: string[] = []

  for (const desc of descriptors) {
    if (desc.origin === "builtin" || !desc.relDir) continue
    const normRelDir = normalizeRelDirUnderRoot(checkoutRoot, desc.relDir)
    if (!normRelDir) continue
    const tree = await readRepoFolder(ctx, checkoutRoot, normRelDir)
    const relPaths = Object.keys(tree.files).map((f) => `${normRelDir}/${f}`)
    if (relPaths.length > 0) {
      pathsByRef.set(desc.ref, relPaths)
      allRelPaths.push(...relPaths)
    }
  }

  const visibility =
    allRelPaths.length > 0 ? await computeGitVisibility(ctx, checkoutRoot, allRelPaths) : null
  const byPath = new Map(visibility?.files.map((f) => [f.relPath, f]) ?? [])

  return descriptors.map((desc) => {
    const usedBy = usage.get(desc.ref) ?? []
    if (desc.origin === "builtin") {
      return { ...desc, usedBy }
    }
    const relPaths = pathsByRef.get(desc.ref)
    if (!relPaths || !visibility) {
      return { ...desc, usedBy }
    }
    const fileEntries = relPaths
      .map((p) => byPath.get(p))
      .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
    const gitShareState =
      visibility.overall === "unknown"
        ? "unknown"
        : summarizeFileStates(fileEntries, visibility.overall)
    return { ...desc, usedBy, gitShareState }
  })
}

/** Populates real `usedBy` and `gitShareState` for one component descriptor. */
export async function enrichComponentDescriptor(
  ctx: Ctx,
  checkoutRoot: string,
  descriptor: ComponentDescriptor,
  rawFiles?: Record<string, RawTreeFile>,
): Promise<ComponentDescriptor> {
  const usage = await collectComponentUsageMap(ctx, checkoutRoot)
  const usedBy = usage.get(descriptor.ref) ?? []
  if (descriptor.origin === "builtin" || !descriptor.relDir) {
    return { ...descriptor, usedBy }
  }
  const normRelDir = normalizeRelDirUnderRoot(checkoutRoot, descriptor.relDir)
  if (!normRelDir) {
    return { ...descriptor, usedBy }
  }
  const filesMap = rawFiles ?? (await readRepoFolder(ctx, checkoutRoot, normRelDir)).files
  const relPaths = Object.keys(filesMap).map((f) => `${normRelDir}/${f}`)
  if (relPaths.length === 0) {
    return { ...descriptor, usedBy }
  }
  const visibility = await computeGitVisibility(ctx, checkoutRoot, relPaths)
  return { ...descriptor, usedBy, gitShareState: visibility.overall }
}
