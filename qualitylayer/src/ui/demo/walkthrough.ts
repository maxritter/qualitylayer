// The change of a smaller demo task as Code reads it: one list of files, from the task's story. Usage-based billing
// has its own (`task/walkthrough.ts`). Illustrative content only.

import type { Walkthrough } from "../../core/review/walkthrough.ts"
import { storyOf } from "./documents.ts"

/** The change of a demo task, or null for a task that has built nothing. */
export function taskWalkthrough(id: string): Walkthrough | null {
  const files = storyOf(id)?.files
  if (files === undefined) return null
  return {
    files: files.map(([path, status, additions, deletions]) => ({
      path,
      status,
      additions,
      deletions,
    })),
  }
}

/** The diff of one file of a smaller task's change: a few lines of what its row says it changed. */
export function taskFileDiff(id: string, path: string): string {
  const file = taskWalkthrough(id)?.files.find((f) => f.path === path)
  const added = Math.min(file?.additions ?? 6, 8)
  const removed = Math.min(file?.deletions ?? 0, 3)
  const body = [
    ...Array.from({ length: removed }, (_, i) => `-  // the earlier version of line ${i + 1}`),
    ...Array.from(
      { length: added },
      (_, i) => `+  // the new line ${i + 1} of ${path.split("/").pop()}`,
    ),
  ]
  return [
    `diff --git a/${path} b/${path}`,
    ...(file?.status === "A" ? ["new file mode 100644", "--- /dev/null"] : [`--- a/${path}`]),
    `+++ b/${path}`,
    `@@ -${file?.status === "A" ? "0,0" : `1,${removed}`} +1,${added} @@`,
    ...body,
    "",
  ].join("\n")
}
