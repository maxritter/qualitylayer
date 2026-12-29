// What a Done means point's recorded status means as a row the person reads. Pure.

import type { RecordedStatus } from "./recorded-points.ts"
import type { ProofRowState } from "./types.ts"

/** What a point's recorded status means for the person; `settled`: no check of it is still to come. */
export function resultState(status: RecordedStatus, settled = false): ProofRowState {
  switch (status) {
    case "passed":
      return "proven"
    case "failed":
    case "missing":
      return "failed"
    case "yours to confirm":
      return "yours"
    case "confirmed by you":
      return "confirmed"
    default:
      return settled ? "not-run" : "checking"
  }
}
