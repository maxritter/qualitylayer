import { applyMakekitFolder, compareMakekitFolder } from "../../src/core/product/import-makekit.ts"

/** Imports everything a Makekit folder adds or changes: the comparison, then all of it applied. */
export async function importMakekitFolder(
  root: string,
  source: string,
  options: Parameters<typeof compareMakekitFolder>[2] = {},
): ReturnType<typeof applyMakekitFolder> {
  const comparison = await compareMakekitFolder(root, source, options)
  if (!comparison.ok) return comparison
  return applyMakekitFolder(root, source, {
    ...options,
    revision: comparison.data.revision,
    select: comparison.data.changes
      .filter(({ state }) => state === "new" || state === "changed")
      .map(({ id }) => id),
  })
}
