// Until version 17: the demo's shipped audit log task as 16.0 left it, with steps under each result and the build's
// own record, so what the App still reads of such a task stays in view.

import { RESULT_WORDS } from "../../core/proof-words.ts"
import type { ProofRow } from "../../core/stop/types.ts"

const STEPS: { title: string; how: string; action: string; expected: string }[] = [
  {
    title: "Picking an actor shows only their entries",
    how: "Each entry in the list names the chosen person.",
    action: "Open the audit log and pick Priya Shah",
    expected: "12 of 500 entries stay, all of them hers",
  },
  {
    title: "A date range includes its first and last day",
    how: "The entries at both edges of the range stay in the list.",
    action: "Pick 1 to 3 October",
    expected: "The entries of 1 October at 00:04 and of 3 October at 23:51 are in the list",
  },
  {
    title: "A filtered log opens from a copied link",
    how: "The same entries show in a new tab.",
    action: "Copy the address of the filtered log and open it in a new tab",
    expected: "The same 12 entries, with both filters set",
  },
]

export const auditRows = (): ProofRow[] =>
  STEPS.map(({ title, how, action, expected }, at) => {
    const evidence = [{ file: `records/audit-${at + 1}.txt`, kind: "output" as const }]
    const ran = "Passed in a scripted run"
    return {
      point: at + 1,
      title,
      how,
      state: "proven",
      words: RESULT_WORDS.proven,
      evidence,
      steps: [{ id: `A${at + 1}`, action, expected, ran, evidence }],
    }
  })

export const AUDIT_BUILD = `# Implement: the build as it runs

## Summary

<!-- ql:summary -->
6 of 6 tasks · 3 of 3 slices

The build is done.
<!-- /ql:summary -->

## Slices

<!-- ql:slices live -->
| # | Slice | In plain words | Now |
|---|---|---|---|
| 1 | Filter by actor | Pick an actor and see only their entries. | done |
| 2 | Filter by date range | Pick two dates and see only the entries between them. | done |
| 3 | Keep the filter in the address | A copied link shows the same entries. | done |
<!-- /ql:slices -->

## Decided while building

<!-- ql:decisions -->
- A range includes both of its days.
<!-- /ql:decisions -->
`
