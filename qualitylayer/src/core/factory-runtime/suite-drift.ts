// What changed in the checkout while a suite ran: code, or only output the suite's own checks left.

import type { CandidateProofDigest } from "../../factory-contracts.ts"
import type { CandidateState } from "./candidate-digest.ts"

/** Whether tracked code changed between two digests. */
export function trackedChanged(a: CandidateProofDigest, b: CandidateProofDigest): boolean {
  return (
    a.headSha !== b.headSha ||
    a.indexDigest !== b.indexDigest ||
    a.workingTreeDigest !== b.workingTreeDigest
  )
}

/** A changed input stays an input on retry. Only files first created by the suite can be outputs. */
export function untrackedChanges(
  start: CandidateState,
  end: CandidateState,
  own: Readonly<Record<string, string>> | undefined,
) {
  const edited = [...start.untracked].flatMap(([path, sum]) =>
    end.untracked.get(path) === sum || own?.[path] === sum ? [] : [path],
  )
  const outputs = [...end.untracked].filter(
    ([path]) => !start.untracked.has(path) || own?.[path] === start.untracked.get(path),
  )
  return { edited, outputs: Object.fromEntries(outputs) }
}
