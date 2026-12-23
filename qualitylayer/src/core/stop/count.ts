// How many results are proven: the one count behind the facts line, the records and the documents.
// Pure, so the App uses it too.

import type { ProofRow, StopFacts } from "./types.ts"

type Counted = Pick<ProofRow, "state">

/** A point the person confirmed counts as proven; one that is still theirs does not. */
export function countProven(rows: readonly Counted[]): NonNullable<StopFacts["points"]> {
  const of = (...states: ProofRow["state"][]) =>
    rows.filter((row) => states.includes(row.state)).length
  return {
    proven: of("proven", "confirmed"),
    total: rows.length,
    failed: of("failed"),
    yours: of("yours"),
  }
}
