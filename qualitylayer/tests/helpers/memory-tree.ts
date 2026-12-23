import type { Tree } from "../../scripts/models/tree.ts"

/** A tree of the model checks from literal files. */
export function memoryTree(files: Record<string, string>, label = "fixture"): Tree {
  const paths = Object.keys(files).sort()
  return {
    label,
    list: (prefix) => paths.filter((path) => path.startsWith(prefix)),
    read: (path) => files[path],
    bytes: (path) => (path in files ? Buffer.from(files[path] as string) : undefined),
    has: (path) => path in files,
  }
}
