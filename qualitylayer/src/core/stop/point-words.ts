// What the records say behind one point of Done means: what proves it, in a line, and the files that
// show it.

import type { PointProof, PointState } from "../done/points.ts"
import type { ProofEvidence, ProofRow } from "./types.ts"

type Behind = NonNullable<ProofRow["proof"]>

/** What this proof proves the point by; undefined where it proves nothing. */
function provenBy(each: PointProof): Behind | undefined {
  if (each.by === "reviewer") return each.verdict === "pass" ? { by: each.by } : undefined
  if (each.by === "picture") return { by: each.by }
  return each.by === "command" && each.current && each.exit === 0
    ? { by: each.by, command: each.command }
    : undefined
}

const STRONGEST_FIRST = ["reviewer", "command", "picture"]

/** What proves the point, the strongest first; undefined while nothing does. */
export function proofBehind({ state, proof }: PointState): Behind | undefined {
  if (state !== "proven") return undefined
  return proof
    .flatMap((each) => provenBy(each) ?? [])
    .sort((a, b) => STRONGEST_FIRST.indexOf(a.by) - STRONGEST_FIRST.indexOf(b.by))[0]
}

export const LEFT_OPEN = "Left open"

const PROVEN_WORDS: Record<Behind["by"], (command?: string) => string | undefined> = {
  command: (command) => `“${command}” passed`,
  reviewer: () => "Checked by a fresh reviewer",
  picture: () => "Shown in a picture",
  person: () => undefined,
}

/** Why a point nothing proves is still open. */
function openWords({ state, proof }: PointState): string | undefined {
  const ran = proof.find((each) => each.by === "command")
  if (ran !== undefined && state === "failed")
    return `“${ran.command}” ended with ${ran.exit ?? "a stop"}`
  if (ran !== undefined && !ran.current) return "The code changed since it was run"
  return state === "shown" ? "A file the agent brought, not checked by QualityLayer" : undefined
}

/** One line on what the word beside the point leaves out. */
export function behindWords(found: PointState, proof: Behind | undefined): string | undefined {
  if (found.left !== undefined) return `${LEFT_OPEN}: ${found.left}`
  return proof === undefined ? openWords(found) : PROVEN_WORDS[proof.by](proof.command)
}

export const evidenceOf = (proof: readonly PointProof[]): ProofEvidence[] =>
  proof.flatMap((each): ProofEvidence[] => {
    if (each.by === "picture") return [{ file: each.file, kind: "picture" }]
    if (each.by === "file") return [{ file: each.file, kind: "output" }]
    return each.by === "command" ? [{ file: each.log, kind: "output" }] : []
  })
