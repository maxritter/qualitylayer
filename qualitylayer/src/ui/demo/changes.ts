// The change of a task in the demo, as the Files tab's card and the Changes page read it: the audit
// task's two files, and a small change for any other. The stories with code of their own read it from there. Illustrative content only.

import type { Changes } from "../api.ts"

const AUDIT: Changes = {
  base: "demo-base",
  head: "demo-build",
  files: [
    { path: "audit/filters.ts", status: "M", additions: 38, deletions: 4 },
    { path: "tests/audit/filters.test.ts", status: "A", additions: 52, deletions: 0 },
  ],
  commits: [
    {
      sha: "illustrative",
      subject: "Filter the audit log by actor and date",
      files: ["audit/filters.ts", "tests/audit/filters.test.ts"],
    },
  ],
  uncommitted: [],
  diff: "diff --git a/audit/filters.ts b/audit/filters.ts\n--- a/audit/filters.ts\n+++ b/audit/filters.ts\n@@ -1,1 +1,2 @@\n-export const filters = []\n+export const filters = [byActor, byDateRange]\n+// The filter is kept in the address, so a link shows the same entries\n",
}

const EXPORT_LIMIT: Changes = {
  base: "demo-base",
  head: "demo-build",
  files: [{ path: "src/export/limit.ts", status: "M", additions: 23, deletions: 6 }],
  commits: [{ sha: "illustrative", subject: "Add one per-account export limit", files: [] }],
  uncommitted: [],
  diff: "diff --git a/src/export/limit.ts b/src/export/limit.ts\n--- a/src/export/limit.ts\n+++ b/src/export/limit.ts\n@@ -1,1 +1,2 @@\n-export const exportReport = handler\n+export const exportReport = withAccountLimit(handler)\n+// Return Retry-After when the limit is reached\n",
}

export const demoTaskChanges = (id: string): Changes => (id === "audit" ? AUDIT : EXPORT_LIMIT)
